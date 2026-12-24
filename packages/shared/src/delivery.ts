/** 一次人工决定绑定一次执行与核对时的交付信息，不保存正文或文件许可。 */
export interface DeliveryDecision {
    action: 'accept' | 'revise';
    feedback: string;
    at: number;
    evidence: string;
    files: string[];
}

export interface DeliveryRequest {
    action: DeliveryDecision['action'];
    feedback: string;
    revision: number;
    evidence: string;
}

export interface DeliveryCheck {
    evidence: string;
    files: string[];
    issue?: string;
}
