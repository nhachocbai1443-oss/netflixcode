import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { getSession, clearSession } from "./PerLoginPage";
import { Button } from "@/components/ui/button";
import {
  Search, LogOut, RefreshCw, Loader2, Key, ExternalLink,
  Copy, CheckCircle2, Clock, AlertCircle, Shield, Wifi, WifiOff
} from "lucide-react";

interface FetchResult {
  code: string | null;
  signinLink: string | null;
  householdLink: string | null;
  timestamp: string;
  emailSubject: string;
}

interface ImapConfigData {
  email: string;
  host: string;
  port: number;
  allowedSenders: string;
  isShared?: boolean;
}

export default function PerUserDashboard() {
  const [, navigate] = useLocation();
  const session = getSession();
  const [result, setResult] = useState<FetchResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [imapConfig, setImapConfig] = useState<ImapConfigData | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  // Dùng ref để tránh setState sau khi component đã unmount
  const isMountedRef = useRef(true);

  // Hết hạn = bị out khỏi web ngay: xóa session, báo 1 câu, về trang đăng nhập
  const kickOut = () => {
    clearSession();
    toast.error("Tài khoản đã hết hạn. Liên hệ admin để được cấp lại quyền truy cập.");
    navigate("/per/login", { replace: true });
  };

  // Kiểm tra session còn sống không: hết hạn theo giờ trong session,
  // hoặc server báo user đã bị xóa/hết hạn → out ngay
  const validateSession = async () => {
    if (!session) return false;
    if (session.expiresAt && new Date(session.expiresAt).getTime() <= Date.now()) {
      kickOut();
      return false;
    }
    try {
      // Gọi dạng /api/per-get-user/<id> (không phải ?userId=...) vì rewrite
      // trong vercel.json là /api/per-get-user/:userId; gọi dạng query sẽ
      // rơi về trang index.html (HTTP 200 giả) và bước kiểm tra thành vô nghĩa.
      const res = await fetch(`/api/per-get-user/${session.id}`);
      if (!res.ok) {
        kickOut();
        return false;
      }
    } catch {
      // Mất mạng thì bỏ qua, để lần kiểm tra sau
    }
    return true;
  };

  useEffect(() => {
    isMountedRef.current = true;
    if (!session) {
      navigate("/per/login", { replace: true });
      return;
    }
    validateSession();
    // Đang mở web mà tới giờ hết hạn thì tự out trong vòng 1 phút
    const timer = setInterval(() => { validateSession(); }, 60000);
    fetch(`/api/per-imap-config?action=user&userId=${session.id}`)
      .then(r => r.json())
      .then(data => {
        if (isMountedRef.current && data && !data.error) setImapConfig(data);
      })
      .catch(() => {});
    return () => {
      isMountedRef.current = false;
      clearInterval(timer);
    };
  }, []);

  if (!session) return null;

  const hasImapConfig = !!imapConfig;

  const handleFetch = async () => {
    setIsFetching(true);
    setFetchError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/per-fetch-codes?userId=${session.id}`);
      const data = await res.json();
      // User đã hết hạn/bị xóa trong lúc đang mở web → out về trang đăng nhập
      if (!res.ok && (res.status === 403 || res.status === 404)) {
        if (isMountedRef.current) {
          clearSession();
          toast.error(data.message || "Tài khoản đã hết hạn. Liên hệ admin để được cấp lại quyền truy cập.");
          navigate("/per/login", { replace: true });
        }
        return;
      }
      if (!res.ok) throw new Error(data.message || data.error || "Không thể lấy mã Perplexity");
      if (isMountedRef.current) {
        setResult(data as FetchResult);
        if (data.code) toast.success("Đã tìm thấy mã xác minh Perplexity!");
        else if (data.signinLink) toast.success("Đã tìm thấy link đăng nhập Perplexity!");
      }
    } catch (err: any) {
      const msg = err.message || "Không thể lấy mã Perplexity";
      if (isMountedRef.current) {
        setFetchError(msg);
        toast.error(msg);
      }
    } finally {
      if (isMountedRef.current) setIsFetching(false);
    }
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Đã sao chép!");
      setTimeout(() => {
        if (isMountedRef.current) setCopied(false);
      }, 2000);
    } catch {
      toast.error("Không thể sao chép");
    }
  };

  // Mã 6 số là chính; link "Sign in" trong email là phụ, hiện thêm nếu có
  const hasCode = result && result.code;
  const hasSigninLink = result && result.signinLink;

  return (
    <div className="min-h-screen bg-background">
      {/* Top bar */}
      <header className="bg-card border-b border-border sticky top-0 z-10">
        <div className="h-1 bg-[#20808d] w-full" />
        <div className="flex items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 bg-[#20808d] rounded-lg flex items-center justify-center shadow-sm">
              <Search className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-bold text-foreground text-sm">
              Per<span className="text-[#20808d]">Fetch</span>
            </span>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted px-3 py-1.5 rounded-full">
              <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
              @{session.username}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => { clearSession(); navigate("/per/login", { replace: true }); }}
            >
              <LogOut className="w-3.5 h-3.5 mr-1.5" />
              Đăng xuất
            </Button>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="max-w-lg mx-auto px-4 py-10">
        <div className="space-y-5">
          {/* Welcome */}
          <div className="text-center">
            <h1 className="text-2xl font-bold text-foreground">Lấy mã Perplexity</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Nhấn nút bên dưới để quét email và lấy mã xác minh mới nhất
            </p>
            {session.expiresAt && (
              <p className="text-xs text-muted-foreground mt-1">
                Hạn dùng: {new Date(session.expiresAt).toLocaleString("vi-VN")}
              </p>
            )}
          </div>

          {/* IMAP status */}
          <div className={`flex items-center gap-3 p-3.5 rounded-xl border text-sm ${
            hasImapConfig
              ? "bg-green-50 border-green-200"
              : "bg-amber-50 border-amber-200"
          }`}>
            {hasImapConfig ? (
              <>
                <Wifi className="w-4 h-4 text-green-600 shrink-0" />
                <p className="font-medium text-green-800">
                  {imapConfig.isShared ? "Dùng IMAP Shared" : "IMAP riêng đã cấu hình"}
                </p>
              </>
            ) : (
              <>
                <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <p className="font-medium text-amber-800">Chưa có cấu hình IMAP</p>
                  <p className="text-xs text-amber-600">Liên hệ admin để được cấu hình email</p>
                </div>
              </>
            )}
          </div>

          {/* Fetch button */}
          <Button
            onClick={handleFetch}
            disabled={isFetching || !hasImapConfig}
            className="w-full h-12 bg-[#20808d] hover:bg-[#20808d]/90 text-white font-semibold text-base shadow-md shadow-[#20808d]/20 disabled:opacity-50"
          >
            {isFetching ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Đang quét email...
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4 mr-2" />
                Lấy mã Perplexity mới nhất
              </>
            )}
          </Button>

          <a
            href="https://www.perplexity.ai"
            target="_blank"
            rel="noopener noreferrer"
            className="block text-center text-xs text-muted-foreground hover:text-foreground underline"
          >
            Mở perplexity.ai để nhập mã
          </a>

          {/* Loading hint */}
          {isFetching && (
            <div className="bg-card border border-border rounded-xl p-5 text-center">
              <div className="flex items-center justify-center gap-2 text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-sm">Đang kết nối IMAP và quét email...</span>
              </div>
              <p className="text-xs text-muted-foreground/60 mt-2">Quá trình này có thể mất 5–15 giây</p>
            </div>
          )}

          {/* Error state */}
          {fetchError && !isFetching && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-700">Không thể lấy mã</p>
                  <p className="text-xs text-red-600 mt-0.5">{fetchError}</p>
                </div>
              </div>
            </div>
          )}

          {/* ── Kết quả: MÃ OTP ── */}
          {hasCode && !isFetching && (
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
              <div className="h-1 bg-[#20808d]" />
              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                      <Key className="w-4 h-4 text-[#20808d]" />
                      Mã xác minh tìm thấy
                    </h3>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
                      <Clock className="w-3 h-3" />
                      <span>{new Date(result!.timestamp).toLocaleString("vi-VN")}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-green-50 border border-green-200">
                    <CheckCircle2 className="w-3 h-3 text-green-600" />
                    <span className="text-xs text-green-700 font-medium">Thành công</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Mã xác minh</p>
                  <div className="flex items-center gap-3 bg-muted/50 border border-border p-4 rounded-xl">
                    <span className="text-4xl font-bold tracking-[0.25em] text-foreground flex-1 select-all font-mono">
                      {result!.code}
                    </span>
                    <button
                      onClick={() => copyToClipboard(result!.code!)}
                      className="p-2.5 hover:bg-accent rounded-lg transition-all text-muted-foreground hover:text-foreground border border-transparent hover:border-border"
                      title="Sao chép mã"
                    >
                      {copied ? (
                        <CheckCircle2 className="w-5 h-5 text-green-500" />
                      ) : (
                        <Copy className="w-5 h-5" />
                      )}
                    </button>
                  </div>
                </div>

                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center">
                  Mã chỉ có hiệu lực 5 phút — nhập ngay vào{" "}
                  <a href="https://www.perplexity.ai" target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                    perplexity.ai
                  </a>
                </p>

                {result!.emailSubject && (
                  <div className="pt-3 border-t border-border">
                    <p className="text-xs text-muted-foreground/60 text-center">
                      Tiêu đề: "{result!.emailSubject}"
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Kết quả: LINK ĐĂNG NHẬP (nút "Sign in" trong email) ── */}
          {hasSigninLink && !isFetching && (
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
              <div className="h-1 bg-[#20808d]" />
              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                      <ExternalLink className="w-4 h-4 text-[#20808d]" />
                      Link đăng nhập Perplexity
                    </h3>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
                      <Clock className="w-3 h-3" />
                      <span>{new Date(result!.timestamp).toLocaleString("vi-VN")}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-green-50 border border-green-200">
                    <CheckCircle2 className="w-3 h-3 text-green-600" />
                    <span className="text-xs text-green-700 font-medium">Thành công</span>
                  </div>
                </div>

                <a
                  href={result!.signinLink!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full py-3.5 px-6 bg-[#20808d] hover:bg-[#186670] active:bg-[#124e56] text-white font-bold text-base rounded-lg transition-colors shadow-md shadow-[#20808d]/30"
                >
                  Đăng nhập Perplexity
                  <ExternalLink className="w-4 h-4" />
                </a>

                <p className="text-xs text-muted-foreground text-center">
                  * Link và mã chỉ có hiệu lực 5 phút
                </p>

                {result!.emailSubject && (
                  <div className="pt-2 border-t border-border">
                    <p className="text-xs text-muted-foreground/60 text-center">
                      Tiêu đề: "{result!.emailSubject}"
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Empty hint */}
          {!result && !isFetching && !fetchError && (
            <div className="text-center py-6">
              <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mx-auto mb-3">
                <Shield className="w-5 h-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">Nhấn nút phía trên để quét email Perplexity</p>
              <p className="text-xs text-muted-foreground/60 mt-1">Hệ thống sẽ tìm email mới nhất từ Perplexity</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
