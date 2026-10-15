import { useEffect, useRef } from 'react';

export function LogViewer({ lines = [], autoScroll = true, emptyMessage = 'No log output yet.' }) {
  const ref = useRef(null);
  const shouldStick = useRef(true);

  useEffect(() => {
    const node = ref.current;
    if (!node || !autoScroll || !shouldStick.current) return;
    node.scrollTop = node.scrollHeight;
  }, [lines, autoScroll]);

  const onScroll = () => {
    const node = ref.current;
    if (!node) return;
    shouldStick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
  };

  if (!lines.length) {
    return <div className="log-viewer muted">{emptyMessage}</div>;
  }

  return (
    <div className="log-viewer" ref={ref} onScroll={onScroll}>
      {lines.map((line, index) => (
        <span key={line.seq ?? index} className={`log-line ${line.stream || 'stdout'}`}>
          <span className="log-seq">{line.seq ?? index + 1}</span>
          {line.line}
        </span>
      ))}
    </div>
  );
}

export default LogViewer;
