import { cn } from "@/lib/utils";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, Fragment, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  // Đổi key mỗi lần remount để React dựng lại toàn bộ cây DOM
  // từ đầu, thay vì vá lại cây DOM đang lệch với thực tế.
  remountKey: number;
}

// Số lần tự remount tối đa cho một đợt lỗi, để tránh lặp vô hạn
// nếu lỗi lặp lại thật trên mọi lần render.
const MAX_AUTO_REMOUNT = 2;

// Lỗi race DOM: React đang chèn/xoá nút thì nút tham chiếu đã không
// còn là con của nút cha nữa. Thường do Chrome tự dịch trang,
// extension trình duyệt hoặc trình quản lý mật khẩu sửa DOM ngoài
// React — hay gặp nhất khi bấm "Lấy mã Netflix mới nhất" trên
// điện thoại, trong khi máy tính không bị.
// Nhận diện theo nội dung message (tiếng Anh lẫn tiếng Việt) thay
// vì chỉ dựa vào error.name, vì tên lỗi có thể khác nhau theo
// trình duyệt/phiên bản.
function isDomRaceError(error: Error): boolean {
  const message = (error.message || "").toLowerCase();
  return (
    message.includes("insertbefore") ||
    message.includes("removechild") ||
    message.includes("not a child") ||
    message.includes("không phải là con")
  );
}

class ErrorBoundary extends Component<Props, State> {
  private autoRemounts = 0;

  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, remountKey: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error) {
    if (isDomRaceError(error) && this.autoRemounts < MAX_AUTO_REMOUNT) {
      this.autoRemounts += 1;
      // Remount toàn bộ cây con bằng key mới: React huỷ cây DOM cũ
      // (đang lệch với DOM thật) và dựng lại từ đầu. Chỉ reset
      // hasError mà giữ nguyên cây cũ thì lần render lại thường
      // vấp đúng lỗi insertBefore/removeChild đó một lần nữa.
      this.setState((prev) => ({
        hasError: false,
        error: null,
        remountKey: prev.remountKey + 1,
      }));
    }
    // Nếu đã remount 2 lần mà vẫn lỗi, hoặc lỗi không thuộc nhóm
    // race DOM trên, giữ nguyên màn hình lỗi để user bấm
    // "Tải lại trang" thay vì lặp vô hạn.
  }

  componentDidUpdate(_prevProps: Props, prevState: State) {
    // Remount thành công thì reset bộ đếm, để lần gặp race
    // condition sau đó vẫn được tự recover tiếp. Render lại mà
    // thất bại thì hàm này không chạy, bộ đếm được giữ nguyên
    // nên vẫn chặn được vòng lặp.
    if (prevState.hasError && !this.state.hasError) {
      this.autoRemounts = 0;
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

    return (
      <Fragment key={this.state.remountKey}>{this.props.children}</Fragment>
    );
  }
}

export default ErrorBoundary;

// Trigger: rebuild bang commit cua chu repo de Vercel khong chan (Hobby + repo rieng tu).

// Repo da public — rebuild sau khi mo public.
