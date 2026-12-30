import { ConfigProvider, Empty, Input, Table, Tree } from 'antd';
import { ChevronRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import { matchingTree, type previewAlternative, type JsonNode } from './structured-data';

const collator = new Intl.Collator('zh-CN', { numeric: true });

function treeTitle(node: JsonNode) {
    return (
        <span className="workspace-tree-label">
            {node.title}
            {node.sample && <small>{node.sample}</small>}
        </span>
    );
}

export function StructuredPreview({
    data,
    searching
}: {
    data: Extract<ReturnType<typeof previewAlternative>, { kind: 'table' | 'tree' }>;
    searching: boolean;
}) {
    const [keyword, setKeyword] = useState('');
    const query = searching ? keyword.trim().toLowerCase() : '';
    const rows = useMemo(
        () => data.table?.rows.filter((row) => row.values.some((value) => value.toLowerCase().includes(query))),
        [data, query]
    );
    const tree = useMemo(() => data.tree && matchingTree(data.tree, query), [data, query]);
    const placeholder = tree ? '搜索键名或值' : '筛选表格内容';
    return (
        <>
            {searching && (
                <div className="workspace-source-controls">
                    <Input
                        autoFocus
                        allowClear
                        prefix={<Search size={14} />}
                        aria-label={placeholder}
                        placeholder={placeholder}
                        value={keyword}
                        onChange={(event) => setKeyword(event.target.value)}
                    />
                </div>
            )}
            {tree ? (
                tree.length ? (
                    <ConfigProvider theme={{ components: { Tree: { titleHeight: 24, indentSize: 18 } } }}>
                        <Tree<JsonNode>
                            key={query}
                            selectable={false}
                            defaultExpandedKeys={query ? undefined : ['1']}
                            defaultExpandAll={!!query}
                            treeData={tree}
                            titleRender={treeTitle}
                            blockNode
                            expandAction="click"
                            switcherIcon={<ChevronRight size={14} />}
                        />
                    </ConfigProvider>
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
