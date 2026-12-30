// Prism 在模块初始化时自动监听字符串消息。此 Worker 传递结构化数据，需先关闭内置监听器。
Object.assign(self, { Prism: { disableWorkerMessageHandler: true } });
