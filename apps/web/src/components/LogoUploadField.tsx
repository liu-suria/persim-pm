import { useRef, useState, type ChangeEvent } from 'react';
import { Image as ImageIcon, Loader2, Trash2, Upload } from 'lucide-react';

interface LogoUploadFieldProps {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
  placeholder?: string;
}

const MAX_RAW_FILE_BYTES = 2 * 1024 * 1024; // 2MB
const MAX_RASTER_DIM = 256;

async function fileToLogoDataUrl(file: File): Promise<string> {
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('图片文件不能超过 2MB');
  }
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  // Keep SVG and ICO untouched
  if (
    file.type === 'image/svg+xml' ||
    file.type === 'image/x-icon' ||
    file.type === 'image/vnd.microsoft.icon' ||
    /\.svg$/i.test(file.name) ||
    /\.ico$/i.test(file.name)
  ) {
    return rawDataUrl;
  }

  // Downscale large raster logos to max 256x256 PNG so storage & favicon stay crisp and lightweight
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h || (w <= MAX_RASTER_DIM && h <= MAX_RASTER_DIM)) {
        resolve(rawDataUrl);
        return;
      }
      const scale = Math.min(MAX_RASTER_DIM / w, MAX_RASTER_DIM / h);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function LogoUploadField({
  label,
  value,
  onChange,
  onNotify,
  placeholder = 'https://cdn.example.com/logo.svg',
}: LogoUploadFieldProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const isDataUrl = value.trim().startsWith('data:image/');

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !/\.(svg|png|jpe?g|webp|ico)$/i.test(file.name)) {
      onNotify?.('请选择 PNG、JPG、WebP、SVG 或 ICO 格式的图片', 'error');
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await fileToLogoDataUrl(file);
      onChange(dataUrl);
      onNotify?.(`已载入本地 Logo（${file.name}），请点击底部保存按钮生效`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Logo 上传失败', 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-semibold text-stone-700">{label}</label>
      <div className="flex items-center gap-2.5">
        {/* Live Thumbnail Preview */}
        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas/60">
          {value.trim() ? (
            <img
              src={value.trim()}
              alt="Logo 预览"
              className="h-full w-full object-contain p-1"
            />
          ) : (
            <ImageIcon className="h-4 w-4 text-stone-400" />
          )}
        </div>

        {/* URL Input or Uploaded Pill */}
        {isDataUrl ? (
          <div className="flex h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 text-xs text-emerald-800">
            <span className="truncate font-medium">已上传本地 Logo 图片（保存后生效）</span>
            <button
              type="button"
              onClick={() => onChange('')}
              className="shrink-0 text-[11px] font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
            >
              改填链接
            </button>
          </div>
        ) : (
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-canvas/50 px-3 text-xs text-stone-900 focus:border-brand focus:bg-white focus:outline-none"
          />
        )}

        {/* Hidden File Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,.svg,.png,.jpg,.jpeg,.webp,.ico"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />

        {/* Upload Button */}
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-white px-3 text-xs font-medium text-stone-700 transition hover:border-brand/50 hover:bg-canvas hover:text-stone-900 disabled:opacity-50"
          title="从本地上传 PNG / JPG / WebP / SVG / ICO 图片"
        >
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          <span>上传图片</span>
        </button>

        {/* Clear Button */}
        {value.trim() && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-stone-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
            title="清除自定义 Logo（恢复自动生成 SVG 品牌标）"
            aria-label="清除自定义 Logo"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <p className="text-[11px] text-stone-400">
        支持粘贴图片 URL 或手动上传本地图片（PNG / JPG / WebP / SVG / ICO，≤ 2MB，自动优化尺寸）
      </p>
    </div>
  );
}
