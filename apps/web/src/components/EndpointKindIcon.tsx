import { Monitor, Smartphone, Tablet } from 'lucide-react';
import { endpointFormFactor } from '@persim/shared';

/** The device icon for an endpoint kind, by its form factor (endpointFormFactor). */
export function EndpointKindIcon({ kind, className }: { kind: string | null | undefined; className?: string }) {
  const form = endpointFormFactor(kind);
  const Icon = form === 'desktop' ? Monitor : form === 'tablet' ? Tablet : Smartphone;
  return <Icon className={className} />;
}
