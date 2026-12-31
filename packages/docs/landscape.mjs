// 逐层生成远峰与松林。固定种子让每次静态构建产生相同的山形。
export function landscape() {
    let seed = 419;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    function ridge(x, y, right, end, roughness) {
        if (right - x <= 2) return [[x, y]];
        const mid = (x + right) / 2;
        const h = (y + end) / 2 + (random() - 0.5) * roughness;
        return [...ridge(x, y, mid, h, roughness * 0.63), ...ridge(mid, h, right, end, roughness * 0.63)];
    }
    const layers = [
        ['#a3bebb', [270, 237, 293, 262, 341, 398, 420, 370, 350, 275, 227, 256, 185]],
        ['#779d98', [240, 326, 310, 365, 410, 427, 450, 443, 408, 358, 336, 275, 295]],
        ['#547f7f', [335, 350, 432, 462, 510, 542, 570, 508, 455, 423, 393, 370, 321]],
        ['#285857', [384, 470, 495, 526, 560, 590, 620, 605, 559, 489, 465, 417, 440]],
        ['#133f40', [523, 550, 625, 640, 685, 690, 718, 692, 613, 580, 546, 511, 466]]
    ];
    const pine = Array.from({ length: 6 }, (_, i) => {
        let path = 'M0 0L2 100H-2Z';
        for (let n = 1; n <= 17; n++) {
            const base = n * 5;
            const width = n * (0.6 + random() * 0.7);
            path +=
                'M0 ' +
                (base - 7) +
                'L-' +
                width.toFixed(1) +
                ' ' +
                (base + 5) +
                ' L0 ' +
                base +
                ' L' +
                (width * (0.7 + random() * 0.6)).toFixed(1) +
                ' ' +
                (base + 4) +
                'Z';
        }
        return '<path id="tree' + i + '" d="' + path + '"/>';
    }).join('');
    const ranges = layers
        .map(([color, points], i) => {
            const line = points.slice(1).flatMap((y, j) => ridge(j * 120, points[j], j * 120 + 120, y, 85 - i * 9));
            const trees =
                i < 2
                    ? ''
                    : line
                          .filter(([x]) => (x < 280 || x > 1160) && random() < 0.68)
                          .map(([x, y]) => {
                              const scale = (random() ** 3 + 0.18) * [0, 0, 0.17, 0.38, 0.86][i];
                              return (
                                  '<use href="#tree' +
                                  Math.floor(random() * 6) +
                                  '" transform="translate(' +
                                  Math.round(x) +
                                  ' ' +
                                  Math.round(y - 86 * scale) +
                                  ') scale(' +
                                  scale.toFixed(2) +
                                  ')"/>'
                              );
                          })
                          .join('');
            return (
                '<linearGradient id="wash' +
                i +
                '" x2="0" y2="1"><stop stop-color="' +
                color +
                '"/><stop offset=".93" stop-color="#faf9f4"/></linearGradient>' +
                '<g fill="url(#wash' +
                i +
                ')" opacity="' +
                (0.68 + i * 0.08) +
                '"><path d="M' +
                line.map(([x, y]) => Math.round(x) + ' ' + Math.round(y)).join('L') +
                'L1440 ' +
                points.at(-1) +
                'V' +
                (488 + i * 99) +
                'H0Z"/><g fill="' +
                color +
                '">' +
                trees +
                '</g></g>'
            );
        })
        .join('');
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" preserveAspectRatio="none"><defs>' +
        pine +
        '</defs>' +
        ranges +
        '<g fill="#244240" transform="translate(267 208)"><path id="bird" d="M-20 -5Q-8 -5 0 0Q5 -8 21 -11Q7 -6 1 4Q-6 -2 -20 -5"/><use href="#bird" transform="translate(44 -26) scale(.64) rotate(12)"/><use href="#bird" transform="translate(-38 16) scale(.45)"/></g></svg>'
    );
}
