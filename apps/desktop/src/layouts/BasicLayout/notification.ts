export async function deliverNotice(
    send: () => Promise<boolean>,
    foreground: () => boolean,
    show: () => void,
    queue: () => void
) {
    try {
        if (await send()) return;
    } catch {
        // IPC 失败与系统拒绝通知走同一条应用内补发路径。
    }
    // 通知中心返回时焦点可能早已恢复，继续排队会错过本次 focus 事件。
    if (foreground()) show();
    else queue();
}
