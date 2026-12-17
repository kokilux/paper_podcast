'use client';

import {
  AlertTriangle,
  ArrowDownToLine,
  BookOpenText,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coffee,
  Download,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  KeyRound,
  ListMusic,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
  type LucideIcon,
} from 'lucide-react';

export const Icons: Record<string, LucideIcon> = {
  AlertTriangle,
  ArrowDownToLine,
  BookOpenText,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coffee,
  Download,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  KeyRound,
  ListMusic,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
};

export type IconName = keyof typeof Icons;

export function Icon({ name, className = 'h-4 w-4', ...rest }: { name: IconName; className?: string } & React.SVGProps<SVGSVGElement>) {
  const Component = Icons[name];
  return <Component className={className} aria-hidden="true" {...rest} />;
}
