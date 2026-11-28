import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownRendererProps {
  content: string;
  className?: string;
  zoom?: number;
}

export const MarkdownRenderer = ({ content, className = '', zoom = 1 }: MarkdownRendererProps) => {
  return (
    <div
      className={`markdown-container ${className}`}
      style={{ '--md-zoom-factor': zoom } as React.CSSProperties}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
};

interface ResizableMarkdownRendererProps {
  sizeId?: string;
  content: string;
  initialHeight?: number;
  zoom?: number;
  className?: string;
}

export const ResizableMarkdownRenderer = ({
  sizeId,
  content,
  initialHeight = 50,
  zoom,
  className = '',
}: ResizableMarkdownRendererProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width] = useState<number | null>(null);
  const [height] = useState<number | null>(() => {
    if (!sizeId) {
      return initialHeight;
    }
    const savedHeight = localStorage.getItem(`md-area-height:${sizeId}`);
    return savedHeight ? parseFloat(savedHeight) : initialHeight;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        let newHeight = 0;
        if (entry.borderBoxSize[0]) {
          newHeight = entry.borderBoxSize[0].blockSize;
        } else {
          newHeight = entry.target.getBoundingClientRect().height;
        }
        if (newHeight > 0 && sizeId) {
          localStorage.setItem(`md-area-height:${sizeId}`, newHeight.toString());
        }
      }
    });
    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, [sizeId]);

  const dynamicStyle = height
    ? { height: `${height}px`, width: width ? `${width}px` : undefined }
    : undefined;

  return (
    <div
      ref={containerRef}
      className={`resizable-markdown-container ${className}`}
      style={dynamicStyle}
    >
      <MarkdownRenderer content={content} zoom={zoom} />
    </div>
  );
};
