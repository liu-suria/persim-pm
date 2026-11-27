import { createContext } from 'react';

// Resolved by the trusted application shell; an embedded document never selects
// its own principal or namespace.
export const PrototypePrincipal = createContext('local');
