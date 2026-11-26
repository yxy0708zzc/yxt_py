"""文档生成与下载。

用例清单：
- 三种格式都能生成，文件落盘且大小与库中记录一致。
- 下载响应带 Content-Length 与 attachment 文件名（中文不乱码）。
- 预览：docx/xlsx 返回 HTML，pdf 返回 inline。
- 越权：他人文档返回 404。
"""
