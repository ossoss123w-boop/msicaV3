import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

type ErrorBoundaryState = {
  hasError: boolean;
  message: string;
};

function parseFriendlyError(error: Error): string {
  try {
    const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
    if (parsed?.error) {
      if (/Missing or insufficient permissions/i.test(parsed.error)) {
        return "Tu cuenta no tiene permisos para completar esta acción en Firestore.";
      }
      if (/Quota exceeded/i.test(parsed.error)) {
        return "Se ha superado la cuota diaria gratuita de Firestore. Se restablecerá mañana.";
      }
      return parsed.error;
    }
  } catch {
    /* non-JSON runtime error */
  }
  return error.message || "Ha ocurrido un error inesperado en la aplicación.";
}

export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: parseFriendlyError(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("AppErrorBoundary:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full grid place-items-center p-6 bg-[#09090d] text-white">
          <div className="panel max-w-md w-full p-6 text-center space-y-4">
            <AlertTriangle className="w-10 h-10 mx-auto text-[var(--color-accent)]" />
            <h1 className="text-xl font-bold">Algo ha ido mal</h1>
            <p className="text-sm text-[var(--color-muted)]">{this.state.message}</p>
            <button
              type="button"
              className="solid-btn mx-auto"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
                window.location.reload();
              }}
            >
              <RotateCcw className="w-4 h-4" />
              <span>Recargar aplicación</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
