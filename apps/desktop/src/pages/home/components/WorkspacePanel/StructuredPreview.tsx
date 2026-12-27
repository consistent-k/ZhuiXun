import { Button, Empty, Flex, Input, Table, Tree } from 'antd';
import { CircleX } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

import { csvRows, jsonTree, matchingTree } from './structured-data';

const collator = new Intl.Collator('zh-CN', { numeric: true });

/** 仅格式化已获准读取的正文。保留源码视图以核对数值精度和原始排版。 */
export function StructuredPreview({
    filename,
    text,
    children
}: {
    filename: string;
    text: string;
    children: ReactNode;
}) {
    const [source, setSource] = useState(false);
    const [keyword, setKeyword] = useState('');
    const query = keyword.trim().toLowerCase();
    const data = useMemo(() => {
        try {
            const body = text.replace(/^\uFEFF/, '');
            if (/\.json$/i.test(filename)) return { tree: jsonTree(body) };
            return { table: csvRows(body) };
        } catch {
            return null;
        }
    }, [filename, text]);
    const rows = useMemo(
        () => data?.table?.rows.filter((row) => row.values.some((value) => value.toLowerCase().includes(query))),
        [data, query]
    );
    const tree = useMemo(() => data?.tree && matchingTree(data.tree, query), [data, query]);
    if (!data)
        return (
            <>
                <p role="status">格式异常或数据过多，已切换到源码。</p>
                {children}
            </>
        );
    return (
        <>
            <Flex gap="small">
                {!source && (
                    <Input
                        size="small"
                        allowClear={{ clearIcon: <CircleX /> }}
                        placeholder={tree ? '搜索键名或值' : '筛选表格内容'}
                        value={keyword}
                        onChange={(event) => setKeyword(event.target.value)}
                    />
                )}
                <Button size="small" onClick={() => setSource((value) => !value)}>
                    {source ? (tree ? '查看树形' : '查看表格') : '查看源码'}
                </Button>
            </Flex>
            {source ? (
                children
            ) : tree ? (
                tree.length ? (
                    <Tree
                        key={query}
                        selectable={false}
                        defaultExpandedKeys={query ? undefined : ['1']}
                        defaultExpandAll={!!query}
                        treeData={tree}
                    />
                ) : (
                    <Empty description="未找到匹配项" />
                )
            ) : (
                <Table
                    size="small"
                    scroll={{ x: 'max-content' }}
                    pagination={{ pageSize: 25, simple: true, hideOnSinglePage: true, showSizeChanger: false }}
                    dataSource={rows}
                    columns={data.table?.header.map((title, index) => ({
                        title: title || '列 ' + (index + 1),
                        key: index,
                        render: (_, record) => record.values[index],
                        sorter: (a, b) => collator.compare(a.values[index], b.values[index])
                    }))}
                />
            )}
        </>
    );
}
