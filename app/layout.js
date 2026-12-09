import './globals.css';
import { CopilotProvider } from '@/components/CopilotContext.jsx';
import { NavShell } from '@/components/NavShell.jsx';
import { CopilotDrawer } from '@/components/CopilotDrawer.jsx';

export const metadata = {
  title: 'Paraclete Legal Desk',
  description: 'Corporate Legal Intake, Redline Prep & Counsel Governance Workspace',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <CopilotProvider>
          <NavShell>{children}</NavShell>
          <CopilotDrawer />
        </CopilotProvider>
      </body>
    </html>
  );
}
