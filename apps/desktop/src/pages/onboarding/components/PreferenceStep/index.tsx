import { ThemeSwitcher } from '@/pages/settings/components/ThemeSwitcher';

/** 引导只保留用户能直接判断的外观偏好，工具加载策略留在应用设置中。 */
export function PreferenceStep() {
    return (
        <div className="onboarding-step onboarding-preference">
            <h2 className="onboarding-step-title">选择喜欢的外观</h2>
            <p className="onboarding-step-desc">也可以直接继续，之后随时在设置中更改。</p>
            <div className="onboarding-preference-block">
                <ThemeSwitcher />
            </div>
        </div>
    );
}

export default PreferenceStep;
