# 来源资料

每个资料类型对应 `fixtures/` 下同名的 UTF-8 JSON 文件。顶层是记录数组，`id` 是这份来源资料内的行号。
文件中的时间字符串如果含 `Z` 则使用 UTC，其他完整时刻含本地偏移。资料保留各来源分别报告的事实，某个来源版本可能先于另一个来源取得。
不同来源的业务字段按下表对应。空值表示该记录未提供该字段。

| 文件 | 字段说明 |
| --- | --- |
| `artifact.json` | parent 指原始资料，cropOf 与 includes 列出印面裁片和译稿所依赖的艺术与文献原件 |
| `permission.json` | rights 为许可使用渠道，region 为适用地区，validUntil 是截止日，revision 是授权人的修订号 |
| `release.json` | citation 用于研究引用，content 是已经发表的对象，downloadedBy 表示已下载方浏览记录 |
| `change.json` | target 是本次更正授权或来源变动所触及的对象 |
