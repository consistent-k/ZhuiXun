<script setup lang="ts">
import { ref } from 'vue';
import { withBase } from 'vitepress';
const repo = 'https://github.com/consistent-k/ZhuiXun';
const version = '2.3.0';
const release = repo + '/releases/download/v' + version + '/';
const downloads = [
    ['macOS', 'Apple 芯片 · DMG', 'ZhuiXun-' + version + '-arm64.dmg'],
    ['Windows', 'x64 安装版 · EXE', 'ZhuiXun-Setup-' + version + '.exe'],
    ['Windows', 'x64 免安装版 · EXE', 'ZhuiXun-' + version + '-portable.exe']
];
const views = [
    ['home', '项目对话', '把读书会的问卷和采购清单放在同一个项目里，接着上次的讨论做预算。'],
    ['agents', '多智能体', '让三位助手分别看问卷、排座位、核预算，随时查看各自的进度。'],
    ['workspace', '文件预览', '对照右侧的现场手册，在对话里调整主持人的时间表，确认差异后写回文件。'],
    ['tasks', '定时任务', '让追寻每天整理开店晨报，周五提醒你核对报名。定时执行时请保持客户端运行。'],
    ['dark', '深色模式', '夜里继续写邀请函。切换到深色外观，项目和对话都还在原处。']
];
const selected = ref(0);
const links = [
    ['01', '接入你常用的模型', '选择云端服务，或接入本机的 Ollama、LM Studio。', 'getting-started'],
    ['02', '让助手学会你的流程', '把常用步骤写成技能，通过 MCP 连接其他工具。', 'skills'],
    ['03', '决定助手可以做什么', '查看命令和文件改动，为不同任务选择审批方式。', 'permissions']
];
</script>
<template>
    <div class="zx">
        <header>
            <a class="brand" :href="withBase('/')"
                ><img :src="withBase('/favicon.svg')" alt="" width="42" height="42" />追寻<span>ZhuiXun</span></a
            >
            <nav>
                <a class="tour" href="#tour">功能</a>
                <a :href="withBase('/getting-started.html')">文档</a>
                <a :href="repo" aria-label="GitHub 仓库"><span class="vpi-social-github" /></a>
                <a class="small" href="#download">下载</a>
            </nav>
        </header>
        <main>
            <div class="scene" aria-hidden="true"></div>
            <section class="intro">
                <a class="version" :href="repo + '/releases/tag/v' + version"
                    ><i /> 追寻 v{{ version }} <span>查看更新 ↗</span></a
                >
                <h1>你的桌面 <em>AI</em> 助理</h1>
                <p>从整理资料到写好一份方案，<wbr />让多个智能体和你一起完成。</p>
                <div class="actions">
                    <a class="solid" href="#download"
                        ><svg
                            width="19"
                            height="19"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.8"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        >
                            <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" /></svg
                        >下载桌面版</a
                    >
                    <a class="guide" :href="withBase('/getting-started.html')">快速上手 <span>→</span></a>
                </div>
            </section>
            <section id="tour" aria-label="产品演示">
                <div class="tabs">
                    <button
                        v-for="([id, name], i) in views"
                        :key="id"
                        :aria-pressed="i === selected"
                        @click="selected = i"
                    >
                        {{ name }}
                    </button>
                </div>
                <figure>
                    <a
                        :href="withBase('/images/' + views[selected][0] + '.png')"
                        target="_blank"
                        rel="noopener"
                        aria-label="查看原图"
                    >
                        <img
                            :src="withBase('/images/' + views[selected][0] + '.png')"
                            :alt="'追寻 · ' + views[selected][1] + '示例界面'"
                            width="1240"
                            height="746"
                            fetchpriority="high"
                        />
                    </a>
                    <figcaption aria-live="polite">{{ views[selected][2] }}</figcaption>
                </figure>
            </section>
            <section class="learn">
                <h2>用自己的方式工作</h2>
                <a v-for="[n, title, description, page] in links" :key="page" :href="withBase('/' + page + '.html')">
                    <i>{{ n }}</i><strong>{{ title }}</strong
                    ><span>{{ description }}</span
                    ><b>↗</b>
                </a>
            </section>
            <section id="download">
                <h2>下载追寻</h2>
                <p>桌面版 v{{ version }} · 安装后需自行接入模型</p>
                <div class="platforms">
                    <a v-for="[name, kind, file] in downloads" :key="file" :href="release + file">
                        <svg v-if="name === 'Windows'" width="27" height="27" viewBox="0 0 24 24" fill="currentColor">
                            <path
                                d="M1 3.5 10 2v9H1zm10.5-1.7L23 0v11H11.5zM1 12.5h9V22l-9-1.5zm10.5 0H23V24l-11.5-1.8z"
                            />
                        </svg>
                        <svg v-else width="30" height="30" viewBox="0 0 24 24" fill="currentColor">
                            <path
                                d="M16.8 0c.2 2.7-1.9 5.5-4.7 5.5C12 3.1 13.9.4 16.8 0M21 8a5.5 5.5 0 0 0 .8 9.7c-1 2.7-3.2 6.3-5.2 6.3-1.5 0-2.3-1-4.4-1s-3.1 1-4.5 1C5 24 2 17.7 2 13.2 2 8.9 4.7 6 8 6c1.8 0 3 1.1 4.2 1.1C13.6 7.1 15 6 17 6c1.6 0 3 .7 4 2"
                            />
                        </svg>
                        <span
                            >{{ name }}<small>{{ kind }}</small></span
                        ><b>↓</b>
                    </a>
                </div>
                <p class="note">
                    macOS 版尚未公证，Windows 版未签名。安装前请核对<a :href="repo + '/releases/tag/v' + version"
                        >发布页的 SHA256 校验值</a
                    >。
                </p>
            </section>
        </main>
        <footer>
            <span>追寻 · ZhuiXun</span><a :href="withBase('/troubleshooting.html')">常见问题</a
            ><a :href="repo + '/issues'">反馈问题 ↗</a><a :href="repo + '/releases'">全部版本 ↗</a>
        </footer>
    </div>
</template>
