"""测试夹具：临时数据库、TestClient、已登录 Cookie。

约定：
- 每个测试用例用独立 schema 或事务回滚，绝不碰真实数据。
- 需要模型的用例一律走 demo provider，禁止在测试里调真实 API。
"""
