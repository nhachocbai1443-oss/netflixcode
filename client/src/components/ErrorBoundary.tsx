import { cn } from "@/lib/utils";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  // Đếm số lần đã tự recover liên tiếp, để tránh lặp vô hạn
  // nếu lỗi lặp lại thật trên mọi lần render.
  private recoverAttempts = 0;

  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error) {
    // Tự động recover với lỗi removeChild / insertBefore
    // (thường do race condition trên mobile: React đang chèn/xoá
    // nút DOM thì nút tham chiếu đã không còn là con của nút cha nữa).
    // Trước đây code chỉ xử lý removeChild, nên insertBefore
    // vẫn rơi ra màn hình lỗi khi bấm "Lấy mã Netflix mới nhất"
    // trên điện thoại, trong khi máy tính không bị.
    const message = (error.message || "").toLowerCase();
    const isDomRaceError =
      error.name === "NotFoundError" &&
      (message.includes("removechild") ||
        message.includes("insertbefore"));

    if (isDomRaceError && this.recoverAttempts < 2) {
      this.recoverAttempts += 1;
      // Reset state để thử render lại thay vì hiện màn hình lỗi
      this.setState({ hasError: false, error: null });
    }
    // Nếu đã thử 2 lần mà vẫn lỗi, hoặc lỗi không thuộc nhóm
    // race condition trên, giữ nguyên màn hình lỗi để user
    // bấm "Tải lại trang" thay vì lặp vô hạn.
  }

  componentDidUpdate(_prevProps: Props, prevState: State) {
    // Render lại thành công sau một lần recover thì reset bộ đếm,
    // để lần gặp race condition sau đó vẫn được recover tiếp.
    // Render lại mà thất bại thì hàm này không chạy, bộ đếm
    // được giữ nguyên nên vẫn chặn được vòng lặp.
    if (prevState.hasError && !this.state.hasError) {
      this.recoverAttempts = 0;
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-center min-h-screen p-8 bg-background">
          <div className="flex flex-col items-center w-full max-w-2xl p-8">
            <AlertTriangle
              size={48}
              className="text-destructive mb-6 flex-shrink-0"
            />

            <h2 className="text-xl mb-4">Đã xảy ra lỗi không mong muốn.</h2>

            <div className="p-4 w-full rounded bg-muted overflow-auto mb-6">
              <pre className="text-sm text-muted-foreground whitespace-break-spaces">
                {this.state.error?.message}
              </pre>
            </div>

            <button
              onClick={() => window.location.reload()}
              className={cn(
                "flex items-center gap-2 px-4 py-2 rounded-lg",
                "bg-primary text-primary-foreground",
                "hover:opacity-90 cursor-pointer"
              )}
            >
              <RotateCcw size={16} />
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
