import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface Props {
  value: string;
  label?: string;
  maxHeight?: number;
}

export function JsonView({ value, label, maxHeight = 220 }: Props) {
  const [pretty, setPretty] = useState(true);
  const [copied, setCopied] = useState(false);

  let formatted = value;
  let isJson = false;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      isJson = true;
      formatted = pretty ? JSON.stringify(parsed, null, 2) : JSON.stringify(parsed);
    }
  } catch {
    isJson = false;
  }

  const handleCopy = () => {
    navigator.clipboard?.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div>
      {(label || isJson) && (
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>
            {label}
            {isJson && <span className="badge badge-neutral" style={{ marginLeft: 8 }}>JSON</span>}
          </span>
          <div className="row" style={{ gap: 6 }}>
            {isJson && (
              <button type="button" className="btn btn-sm" onClick={() => setPretty((v) => !v)}>
                {pretty ? 'Raw' : 'Pretty'}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              {copied ? <Check size={12} color="#15803d" /> : <Copy size={12} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
      <pre className="code-box" style={{ maxHeight, overflowY: 'auto' }}>
        {formatted}
      </pre>
    </div>
  );
}
