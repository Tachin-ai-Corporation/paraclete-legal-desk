import { Geist, Geist_Mono } from 'next/font/google';
import { CopilotProvider } from '@/components/CopilotContext.jsx';
import { NavShell } from '@/components/NavShell.jsx';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata = {
  title: {
    default: 'Legal Desk · Paraclete',
    template: '%s · Paraclete Legal Desk',
  },
  description: 'Unified @legal Intake, Contract Redline Prep, Obligations & Counsel Governance Workspace.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <CopilotProvider>
          <NavShell>{children}</NavShell>
        </CopilotProvider>
      </body>
    </html>
  );
}
