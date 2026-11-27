# 篆刻资料数字出版的印面、译文与引用

资料室保存印面、目录和授权回条的合成记录，样本只用抽象对象代号，无馆藏影像。

## 本地运行

运行环境使用 Node.js 22.23.4。程序只使用 Node.js 标准库。

```shell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run records -- release Pub-6
```

检索命令读取对应来源的合成资料，返回原始 JSON 记录。省略最后一个参数可查看该资料类型的全部记录。

[来源资料字段](docs/records.md)
