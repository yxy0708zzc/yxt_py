"""测试夹具：临时数据库、TestClient、已登录 Cookie。

约定：
- 每个测试用例用独立 schema 或事务回滚，绝不碰真实数据。
- 测试禁止调用真实模型 API：需要模型时在用例内注入假 provider。
"""
