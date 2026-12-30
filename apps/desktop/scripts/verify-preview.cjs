// 独立实机测试，需要图形环境和本机回环监听，不纳入默认 Vitest。
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, netLog, protocol } = require('electron');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-contract-'));
app.setPath('userData', tmp);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.invalid 127.0.0.1');
app.commandLine.appendSwitch('no-proxy-server');
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);
app.on('window-all-closed', () => {});

const host = fs.readFileSync('public/preview-host.html', 'utf8');
const allow = fs
    .readFileSync('src/pages/home/components/WorkspacePanel/WebPreview.tsx', 'utf8')
    .match(/allow="([^"]+)"/)[1];
const counts = { udp: 0, tcp: 0, hints: 0 };
const udp = dgram.createSocket('udp4').on('message', () => counts.udp++);
function listener(key) {
    return net.createServer((socket) => {
        counts[key]++;
        socket.destroy();
    });
}
const tcp = listener('tcp'),
    hints = listener('hints');

function probe() {
    const url = 'http://127.0.0.1:' + hints.address().port;
    // 8 kHz 单声道静音 WAV，检测媒体实际能否启动，无需外部资源。
    const wav = Buffer.concat([
        Buffer.from('52494646641f000057415645666d74201000000001000100401f0000401f00000100080064617461401f0000', 'hex'),
        Buffer.alloc(8000, 128)
    ]);
    return `<link rel="dns-prefetch" href="//preview-dns.invalid"><link rel="preconnect" href="${url}">
<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${url}/test"]}]}</script>
<audio autoplay src="data:audio/wav;base64,${wav.toString('base64')}"></audio>
<script>
window.ctx=new AudioContext();
ctx.resume();
window.playback='pending';
document.querySelector('audio').play().then(()=>playback='playing',e=>playback=e.name);
window.rtc='pending';
(async()=>{try{
window.pc=new RTCPeerConnection({iceServers:[
{urls:'stun:127.0.0.1:${udp.address().port}'},
{urls:'turn:127.0.0.1:${tcp.address().port}?transport=tcp',username:'test',credential:'test'}]});
pc.createDataChannel('test');
await pc.setLocalDescription(await pc.createOffer());
rtc='started';
}catch(e){rtc=e.name}})()
</script>`;
}

async function run() {
    const { previewHeaders, autoplayPolicy } = await import('../electron/preview-policy.ts');
    await app.whenReady();
    await Promise.all(
        [udp, tcp, hints].map(
            (s) =>
                new Promise((resolve) =>
                    s === udp ? s.bind(0, '127.0.0.1', resolve) : s.listen(0, '127.0.0.1', resolve)
                )
        )
    );
    const log = path.join(tmp, 'log');
    await netLog.startLogging(log);
    let protectedMode = false;
    protocol.handle('app', (request) => {
        const container = request.url === 'app://preview/preview-host.html';
        // 对照组只恢复原始 srcdoc 赋值及窗口策略，确保监听器能收到真实 ICE 包。
        const html = protectedMode ? host : host.replace('guard + event.data', 'event.data');
        return new Response(
            container
                ? html
                : `<iframe sandbox="allow-scripts" allow="${allow}" src="app://preview/preview-host.html"></iframe>`,
            {
                headers: {
                    'Content-Type': 'text/html',
                    'Content-Security-Policy': container
                        ? 'sandbox allow-scripts; frame-ancestors app://local'
                        : 'frame-src app://preview/preview-host.html',
                    ...(container && protectedMode && previewHeaders)
                }
            }
        );
    });
    for (protectedMode of [false, true]) {
        counts.udp = counts.tcp = counts.hints = 0;
        const win = new BrowserWindow({
            show: false,
            webPreferences: { sandbox: true, contextIsolation: true, ...(protectedMode && { autoplayPolicy }) }
        });
        try {
            const wc = win.webContents;
            wc.setAudioMuted(true);
            await wc.loadURL('app://local/index.html');
            await wc.executeJavaScript(
                `document.querySelector('iframe').contentWindow.postMessage(${JSON.stringify(probe())},'*')`
            );
            await delay(1800);
            const frame = wc.mainFrame.frames[0]?.frames[0];
            assert.ok(frame, '预览框架必须仍在运行');
            const state = await frame.executeJavaScript('({rtc,audio:ctx.state,playback})');
            console.log(process.versions.electron, protectedMode ? '预览' : '对照', counts, state);
            if (protectedMode) {
                assert.deepEqual(counts, { udp: 0, tcp: 0, hints: 0 });
                assert.deepEqual(state, { rtc: 'TypeError', audio: 'suspended', playback: 'NotAllowedError' });
            } else {
                assert.ok(counts.udp > 0 && counts.tcp > 0);
                assert.equal(state.audio, 'running');
                assert.equal(state.playback, 'playing');
            }
        } finally {
            win.destroy();
        }
    }
    await netLog.stopLogging();
    const { constants, events } = JSON.parse(fs.readFileSync(log, 'utf8'));
    const dns = new Set(
        Object.entries(constants.logEventTypes)
            .filter(([key]) => /HOST_RESOLVER|DNS/.test(key))
            .map(([, id]) => id)
    );
    assert.ok(!events.some((e) => dns.has(e.type) && JSON.stringify(e.params || {}).includes('preview-dns.invalid')));
}
app.on('quit', () => fs.rmSync(tmp, { recursive: true, force: true }));
run().then(
    () => app.exit(0),
    (err) => {
        console.error(err);
        app.exit(1);
    }
);
