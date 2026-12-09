'use client';

import React, { createContext, useContext, useState } from 'react';

const CopilotContext = createContext({
  open: false,
  setOpen: () => {},
  viewContext: null,
  setViewContext: () => {},
  agentName: 'Legal Advisor',
  setAgentName: () => {},
});

export function CopilotProvider({ children }) {
  const [open, setOpen] = useState(false);
  const [viewContext, setViewContext] = useState(null);
  const [agentName, setAgentName] = useState('Legal Advisor');

  return (
    <CopilotContext.Provider value={{ open, setOpen, viewContext, setViewContext, agentName, setAgentName }}>
      {children}
    </CopilotContext.Provider>
  );
}

export function useCopilot() {
  return useContext(CopilotContext);
}
