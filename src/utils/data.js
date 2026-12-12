// 小程序的 require 只补 .js，不会解析目录下的 index.js。
// 业务代码统一 require('./utils/data')，这里转发到 utils/data/index.js。
module.exports = require('./data/index');
