import { AppShell } from './components/layout/shell/AppShell';
import { AppProviders } from './contexts/AppProviders';

export default function App() {
  return (
    <AppProviders>
      <AppShell />
    </AppProviders>
  );
}
