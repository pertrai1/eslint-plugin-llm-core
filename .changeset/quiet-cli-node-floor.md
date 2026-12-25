---
"llm-core-quality": patch
---

Align the declared Node engine range with the documented ESLint 10 runtime requirements (Node 20.19+ on 20.x, Node 22.13+ on 22.x, or Node 24 and later). Fresh strict installs failed at Node 20.19.0 and 22.13.0 due to transitive dependency requirements; this change does not resolve those failures (see [#489](https://github.com/pertrai1/eslint-plugin-llm-core/issues/489)).
