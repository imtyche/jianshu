#  SW (Swagger Debugger)

基于 **Vue 3 + Vite + Ant Design Vue 4** 的 Swagger/OpenAPI 在线调试工具。

## 功能特性

- ✅ 支持导入 **Swagger 2.0** 与 **OpenAPI 3.x** JSON 文件
- ✅ 支持通过 URL 加载文档（如 `http://xxx/v3/api-docs`）
- ✅ 左侧菜单按 Tag 分组，商务风格布局
- ✅ 按 API 名称 / 路径 / 方法搜索
- ✅ 全局 Header 配置（Authorization、Content-Type 等）
- ✅ 自动解析 Path / Query / Header 参数
- ✅ **自动解析请求体 Schema**，展示字段名、类型、是否必填、说明
- ✅ 根据 Schema 生成示例 JSON
- ✅ 发送真实 HTTP 请求并查看响应（状态码、耗时、Body）
- ✅ 可编辑 Base URL

## 快速开始

```bash
cd swagger-debugger
npm install
npm run dev
```

浏览器打开 http://localhost:5173

## 使用说明

1. 点击左侧 **「导入 / 加载文档」**
2. 选择「从 URL 加载」输入文档地址，或「上传 JSON 文件」
3. 左侧菜单选择要调试的接口
4. 填写路径/查询参数，编辑请求体 JSON
5. 点击右上角或底部 **「发送请求」** 查看响应
6. 通过「全局 Header」设置 Token 等公共请求头

## 跨域说明

浏览器直接请求外部 API 可能遇到 CORS 限制。解决方案：

- 让后端开启 CORS
- 使用浏览器跨域插件
- 或配置 Vite 代理（在 `vite.config.ts` 中添加 server.proxy）

## 技术栈

- Vue 3 + TypeScript
- Vite
- Ant Design Vue 4
- Axios
