import anthropic from '@lobehub/icons-static-svg/icons/anthropic.svg';
import baiducloud from '@lobehub/icons-static-svg/icons/baiducloud-color.svg';
import bailian from '@lobehub/icons-static-svg/icons/bailian-color.svg';
import cerebras from '@lobehub/icons-static-svg/icons/cerebras-color.svg';
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg';
import deepinfra from '@lobehub/icons-static-svg/icons/deepinfra-color.svg';
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import doubao from '@lobehub/icons-static-svg/icons/doubao-color.svg';
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg';
import grok from '@lobehub/icons-static-svg/icons/grok.svg';
import groq from '@lobehub/icons-static-svg/icons/groq.svg';
import huaweicloud from '@lobehub/icons-static-svg/icons/huaweicloud-color.svg';
import hunyuan from '@lobehub/icons-static-svg/icons/hunyuan-color.svg';
import kimi from '@lobehub/icons-static-svg/icons/kimi.svg';
import lmstudio from '@lobehub/icons-static-svg/icons/lmstudio.svg';
import meta from '@lobehub/icons-static-svg/icons/meta-color.svg';
import minimax from '@lobehub/icons-static-svg/icons/minimax-color.svg';
import mistral from '@lobehub/icons-static-svg/icons/mistral-color.svg';
import modelscope from '@lobehub/icons-static-svg/icons/modelscope-color.svg';
import moonshot from '@lobehub/icons-static-svg/icons/moonshot.svg';
import nvidia from '@lobehub/icons-static-svg/icons/nvidia-color.svg';
import ollama from '@lobehub/icons-static-svg/icons/ollama.svg';
import openai from '@lobehub/icons-static-svg/icons/openai.svg';
import openrouter from '@lobehub/icons-static-svg/icons/openrouter.svg';
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg';
import siliconcloud from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg';
import spark from '@lobehub/icons-static-svg/icons/spark-color.svg';
import stepfun from '@lobehub/icons-static-svg/icons/stepfun-color.svg';
import together from '@lobehub/icons-static-svg/icons/together-color.svg';
import vllm from '@lobehub/icons-static-svg/icons/vllm-color.svg';
import volcengine from '@lobehub/icons-static-svg/icons/volcengine-color.svg';
import xai from '@lobehub/icons-static-svg/icons/xai.svg';
import xiaomimimo from '@lobehub/icons-static-svg/icons/xiaomimimo.svg';
import zhipu from '@lobehub/icons-static-svg/icons/zhipu-color.svg';
import type { ProviderView } from '@zhuixun/shared';
import { Box, Cable, Server } from 'lucide-react';

import { localEndpoint } from '@/utils/provider-endpoint';

import { modelBrand } from './modelBrand';
import { presets } from './presets';

const logos: Record<string, string> = {
    anthropic,
    bailian,
    baiducloud,
    cerebras,
    claude,
    deepinfra,
    deepseek,
    doubao,
    gemini,
    grok,
    groq,
    huaweicloud,
    hunyuan,
    kimi,
    lmstudio,
    meta,
    minimax,
    mistral,
    modelscope,
    moonshot,
    nvidia,
    ollama,
    openai,
    openrouter,
    qwen,
    siliconcloud,
    spark,
    stepfun,
    together,
    vllm,
    volcengine,
    xai,
    xiaomimimo,
    zhipu,
    zai: zhipu,
    aliyun: bailian,
    alicode: bailian,
    alitoken: bailian,
    arkcode: volcengine,
    qianfan: baiducloud,
    huawei: huaweicloud,
    siliconflow: siliconcloud,
    mimo: xiaomimimo,
    miplan: xiaomimimo
};
const hosts = new Map(
    presets
        .filter((p) => p.baseURL && p.group !== '本地')
        .map((p) => [new URL(p.baseURL).hostname, p.name.toLowerCase()])
);
const mono = new Set([anthropic, openai, openrouter, ollama, lmstudio, groq, grok, xai, xiaomimimo, moonshot, kimi]);

type Provider = Pick<ProviderView, 'name' | 'kind' | 'baseURL'>;
function providerBrand(p: Provider) {
    const url = URL.parse(p.baseURL);
    const preset = presets.find((item) => item.baseURL && item.baseURL === p.baseURL);
    return preset?.name.toLowerCase() ?? (url && hosts.get(url.hostname)) ?? p.name.toLowerCase();
}

export function BrandIcon(props: ({ provider: Provider } | { model: string }) & { size?: number }) {
    const size = props.size ?? 18;
    const brand = 'provider' in props ? providerBrand(props.provider) : modelBrand(props.model);
    const icon = Object.hasOwn(logos, brand) ? logos[brand] : undefined;
    const style = { flexShrink: 0, width: size, height: size };
    if (!icon) {
        const Fallback =
            'model' in props ? Box : localEndpoint(props.provider.kind, props.provider.baseURL) ? Server : Cable;
        return <Fallback aria-hidden style={style} />;
    }
    if (mono.has(icon))
        return (
            <span
                aria-hidden
                style={{
                    ...style,
                    display: 'inline-block',
                    backgroundColor: 'currentColor',
                    mask: 'url("' + icon + '") center / contain no-repeat'
                }}
            />
        );
    return <img aria-hidden alt="" draggable={false} style={style} src={icon} />;
}
