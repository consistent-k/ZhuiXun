/** 引导第一步：品牌与应用简介，引导用户开始最小必要配置 */
export function WelcomeStep() {
    return (
        <div className="onboarding-step onboarding-welcome">
            <h2 className="onboarding-step-title">欢迎使用追寻</h2>
            <p className="onboarding-step-desc">先连接一个 AI 模型，再选择你喜欢的外观。</p>
            <ul className="onboarding-welcome-list">
                <li>请准备模型 ID 和服务商密钥。本机服务未开启鉴权时可省略密钥。</li>
                <li>已有配置可直接选择。激活后可以测试连接，再开始对话。</li>
            </ul>
        </div>
    );
}

export default WelcomeStep;
