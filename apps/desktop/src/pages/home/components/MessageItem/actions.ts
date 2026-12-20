export { canReplaceReply, messageText } from '@/chat/revisions';

export function appendDraft(previous: string, text: string) {
    if (!previous || previous === text) return text;
    return previous + (previous.endsWith('\n') ? '' : '\n') + text;
}
