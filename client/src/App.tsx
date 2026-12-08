import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import { useEffect } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import LoginPage, { getSession } from "./pages/LoginPage";
import AdminDashboard from "./pages/AdminDashboard";
import UserDashboard from "./pages/UserDashboard";
import PerLoginPage, { getSession as getPerSession } from "./pages/PerLoginPage";
import PerAdminDashboard from "./pages/PerAdminDashboard";
import PerUserDashboard from "./pages/PerUserDashboard";

// Dùng useEffect thay vì Redirect để tránh race condition với React 19 concurrent mode trên mobile
function HomeRedirect() {
  const [, navigate] = useLocation();
  useEffect(() => {
    const session = getSession();
    if (!session) {
      navigate("/login", { replace: true });
    } else if (session.isAdmin) {
      navigate("/admin", { replace: true });
    } else {
      navigate("/dashboard", { replace: true });
    }
  }, []);
  return null;
}

// Perplexity (/per) — dùng session riêng (perplexity_session), tách hẳn Netflix
function PerHomeRedirect() {
  const [, navigate] = useLocation();
  useEffect(() => {
    const session = getPerSession();
    if (!session) {
      navigate("/per/login", { replace: true });
    } else if (session.isAdmin) {
      navigate("/per/admin", { replace: true });
    } else {
      navigate("/per/dashboard", { replace: true });
    }
  }, []);
  return null;
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={HomeRedirect} />
      <Route path="/login" component={LoginPage} />
      <Route path="/admin" component={AdminDashboard} />
      <Route path="/dashboard" component={UserDashboard} />
      <Route path="/per" component={PerHomeRedirect} />
      <Route path="/per/login" component={PerLoginPage} />
      <Route path="/per/admin" component={PerAdminDashboard} />
      <Route path="/per/dashboard" component={PerUserDashboard} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster richColors position="top-right" />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
