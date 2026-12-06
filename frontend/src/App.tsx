import { RouterProvider } from 'react-router';
import { AppProviders } from './app/providers';
import { AppStatus } from './app/AppStatus';
import { router } from './app/router';
import { AuthProvider } from './auth/context/AuthProvider';

export default function App(): React.ReactElement {
  return (
    <AppProviders>
      <AuthProvider>
        <RouterProvider router={router} />
        <AppStatus />
      </AuthProvider>
    </AppProviders>
  );
}
