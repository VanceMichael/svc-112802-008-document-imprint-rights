// 服务状态：对象、许可、发布、变动四类记录，编号按既有记录顺延。

export function createState() {
  return {
    artifacts: new Map(),
    licenses: new Map(),
    releases: new Map(),
    changes: new Map(),
  };
}

export function mintId(map, prefix) {
  const pattern = new RegExp('^' + prefix + '-(\\d+)$');
  let max = 0;
  for (const key of map.keys()) {
    const match = pattern.exec(key);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}-${max + 1}`;
}

export function mintCitation(releases) {
  let max = 0;
  for (const release of releases.values()) {
    const match = /^study:seal:(\d+)$/.exec(release.citation ?? '');
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `study:seal:${max + 1}`;
}
