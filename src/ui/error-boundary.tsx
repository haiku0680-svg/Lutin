import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from '@/ui/states';

interface ErrorBoundaryProps {
  /** Ce qui est protégé, pour le message : « le terminal », « le tableau de bord ». */
  what: string;
  compact?: boolean;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Cloisonne une zone de l'interface : si son rendu plante, seule cette zone affiche une
 * erreur (avec un bouton pour réessayer), le reste de l'app continue de fonctionner.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[interface] plantage dans ${this.props.what} :`, error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <ErrorState
        title={`Un problème est survenu dans ${this.props.what}`}
        message={this.state.error.message}
        onRetry={() => this.setState({ error: null })}
        compact={this.props.compact}
      />
    );
  }
}
