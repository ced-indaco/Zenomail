import React from 'react';
import {
  Briefcase,
  FileText,
  Headset,
  Layers,
  Receipt,
  Shield,
  Truck,
  UserCheck,
  Wrench,
} from 'lucide-react';
import type { LifecycleIconKey } from '../lib/lifecycleService';

export const LIFECYCLE_ICON_OPTIONS: { key: LifecycleIconKey; label: string }[] = [
  { key: 'briefcase', label: 'Offerta / Business' },
  { key: 'headset', label: 'Assistenza' },
  { key: 'receipt', label: 'Fattura / Amm.' },
  { key: 'truck', label: 'Consegna / Ordine' },
  { key: 'user_check', label: 'Candidatura / HR' },
  { key: 'file_text', label: 'Contratto / Doc' },
  { key: 'wrench', label: 'Intervento / Tecnico' },
  { key: 'shield', label: 'Compliance / Legale' },
  { key: 'layers', label: 'Processo generico' },
];

export const LifecycleIcon: React.FC<{
  iconKey: LifecycleIconKey;
  className?: string;
}> = ({ iconKey, className = 'h-4 w-4' }) => {
  switch (iconKey) {
    case 'briefcase':
      return <Briefcase className={className} />;
    case 'headset':
      return <Headset className={className} />;
    case 'receipt':
      return <Receipt className={className} />;
    case 'truck':
      return <Truck className={className} />;
    case 'user_check':
      return <UserCheck className={className} />;
    case 'file_text':
      return <FileText className={className} />;
    case 'wrench':
      return <Wrench className={className} />;
    case 'shield':
      return <Shield className={className} />;
    default:
      return <Layers className={className} />;
  }
};
