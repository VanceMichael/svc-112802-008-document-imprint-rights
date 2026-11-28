// 从 fixtures/ 的来源资料建立服务状态。
// 变动记录按来源顺序应用：授权修订触发复核撤下，字样更正标记前版，撤换确认落在撤下之后。
import { readRecords } from './records.mjs';
import { createState } from './state.mjs';
import { grantLicense, importRelease, registerArtifact, registerChange } from './service.mjs';

export async function seedFromFixtures(now) {
  const state = createState();
  for (const artifact of await readRecords('artifact')) registerArtifact(state, artifact);
  for (const license of await readRecords('permission')) grantLicense(state, license);
  for (const release of await readRecords('release')) importRelease(state, release);
  for (const change of await readRecords('change')) registerChange(state, change, now);
  return state;
}
