// 许可计算。
// 裁片（cropOf）与修订稿（parent）沿用原件的适用范围：自身许可只能在此范围内收窄。
// 展签能否发布取决于展示用到的全部原件与编辑内容在指定渠道、地区、时间上的有效授权。

export function dateOnly(value) {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

function intersectSet(left, right) {
  return new Set([...left].filter((item) => right.has(item)));
}

function minDate(left, right) {
  if (left == null) return right ?? null;
  if (right == null) return left;
  return left <= right ? left : right;
}

// 对象沿 cropOf/parent 的祖先链（不含自身）。
export function lineageOf(artifacts, id) {
  const chain = [];
  const seen = new Set([id]);
  let current = artifacts.get(id);
  while (current) {
    const parentId = current.cropOf ?? current.parent;
    if (!parentId || seen.has(parentId)) break;
    seen.add(parentId);
    const parent = artifacts.get(parentId);
    if (!parent) break;
    chain.push(parent);
    current = parent;
  }
  return chain;
}

// 某对象现行有效的许可：修订号最大的一份。
export function currentLicense(licenses, target) {
  let best = null;
  for (const license of licenses.values()) {
    if (license.target !== target) continue;
    if (!best || (license.revision ?? 0) > (best.revision ?? 0)) best = license;
  }
  return best;
}

function permissionOf(license) {
  return {
    rights: new Set(license.rights ?? []),
    regions: new Set(license.region ?? []),
    validUntil: license.validUntil ?? null,
    license: license.id,
  };
}

// 有效许可 = 自身许可与原件有效许可的交集；未单独授权时沿用原件范围。
export function effectivePermission(artifacts, licenses, id) {
  const artifact = artifacts.get(id);
  if (!artifact) return null;
  const own = currentLicense(licenses, id);
  const ownPerm = own ? permissionOf(own) : null;
  const [ancestor] = lineageOf(artifacts, id);
  if (!ancestor) return ownPerm;
  const inherited = effectivePermission(artifacts, licenses, ancestor.id);
  if (!ownPerm) return inherited;
  if (!inherited) return null;
  return {
    rights: intersectSet(ownPerm.rights, inherited.rights),
    regions: intersectSet(ownPerm.regions, inherited.regions),
    validUntil: minDate(ownPerm.validUntil, inherited.validUntil),
    license: ownPerm.license,
  };
}

// 有效许可是否覆盖指定的渠道、地区与时刻。validUntil 为含当日在内的截止日。
export function covers(perm, { channel, region, at } = {}) {
  if (!perm) return false;
  if (channel && !perm.rights.has(channel)) return false;
  if (region && !perm.regions.has(region)) return false;
  if (at && perm.validUntil && dateOnly(at) > perm.validUntil) return false;
  return true;
}

// 展示用到的全部对象：自身、includes 递归组成、每个对象沿 cropOf/parent 的原件链。
export function usageClosure(artifacts, id) {
  const out = [];
  const seen = new Set();
  const visit = (artifactId) => {
    if (seen.has(artifactId)) return;
    seen.add(artifactId);
    const artifact = artifacts.get(artifactId);
    if (!artifact) return;
    out.push(artifact);
    for (const included of artifact.includes ?? []) visit(included);
    for (const ancestor of lineageOf(artifacts, artifactId)) {
      if (!seen.has(ancestor.id)) {
        seen.add(ancestor.id);
        out.push(ancestor);
      }
    }
  };
  visit(id);
  return out;
}

// 直接或间接依赖某对象的衍生内容（裁片、修订稿、展签及其上游）。
export function dependentsOf(artifacts, id) {
  const out = [];
  for (const artifact of artifacts.values()) {
    if (artifact.id === id) continue;
    if (usageClosure(artifacts, artifact.id).some((item) => item.id === id)) out.push(artifact);
  }
  return out;
}

export function serializePerm(perm) {
  if (!perm) return null;
  return {
    rights: [...perm.rights].sort(),
    region: [...perm.regions].sort(),
    validUntil: perm.validUntil,
    license: perm.license,
  };
}

function explainFailure(perm, use) {
  if (!perm) return { reason: '无有效许可', missing: { channel: use.channel ?? null, region: use.region ?? null } };
  const missing = {};
  if (use.channel && !perm.rights.has(use.channel)) missing.channel = use.channel;
  if (use.region && !perm.regions.has(use.region)) missing.region = use.region;
  if (use.at && perm.validUntil && dateOnly(use.at) > perm.validUntil) missing.expired = perm.validUntil;
  return { reason: '许可不覆盖指定渠道、地区或时间', missing, effective: serializePerm(perm) };
}

// 发布核准：全部涉及对象均须有效授权；未单独授权的复合展签以其组成素材为准。
export function checkPublishable(artifacts, licenses, contentId, use) {
  const failures = [];
  for (const artifact of usageClosure(artifacts, contentId)) {
    if (artifact.includes && !currentLicense(licenses, artifact.id)) continue;
    const perm = effectivePermission(artifacts, licenses, artifact.id);
    if (!covers(perm, use)) {
      failures.push({
        artifact: artifact.id,
        medium: artifact.medium,
        rightsHolder: artifact.rightsHolder,
        ...explainFailure(perm, use),
      });
    }
  }
  return { ok: failures.length === 0, failures };
}
