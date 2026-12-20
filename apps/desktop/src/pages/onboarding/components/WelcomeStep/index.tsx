/** 引导第一步：品牌与应用简介，引导用户开始最小必要配置 */
export function WelcomeStep() {
    return (
        <div className="onboarding-step onboarding-welcome">
            <h2 className="onboarding-step-title">欢迎使用追寻</h2>
            <p className="onboarding-step-desc">先连接一个 AI 模型，再选择你喜欢的外观。</p>
            <ul className="onboarding-welcome-list">
                <li>准备好服务商的 API 地址、密钥和模型名称。</li>
                <li>已有模型配置可以直接使用，外观随时可以更改。</li>
            </ul>
        </div>
    );
}

export default WelcomeStep;
