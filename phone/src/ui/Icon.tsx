/**
 * Line icons (design/DESIGN.md「Shapes」: 线性 1.7 到 2px，不用实心色块). lucide shapes are pulled
 * in one file at a time: the package's barrel would drag 5000 modules into the bundle and into
 * every jest run.
 */

import React from 'react';
import Bell from 'lucide-react-native/icons/bell';
import Check from 'lucide-react-native/icons/check';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Inbox from 'lucide-react-native/icons/inbox';
import Loader from 'lucide-react-native/icons/loader';
import Pause from 'lucide-react-native/icons/pause';
import Play from 'lucide-react-native/icons/play';
import QrCode from 'lucide-react-native/icons/qr-code';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import Settings from 'lucide-react-native/icons/settings';
import Shield from 'lucide-react-native/icons/shield';
import Square from 'lucide-react-native/icons/square';
import Volume2 from 'lucide-react-native/icons/volume-2';
import X from 'lucide-react-native/icons/x';
import {useTheme} from './theme';

/** Icon names the app uses; each one is a single lucide module above. */
export const ICONS = {
  bell: Bell,
  check: Check,
  'chevron-left': ChevronLeft,
  inbox: Inbox,
  loader: Loader,
  pause: Pause,
  play: Play,
  'qr-code': QrCode,
  'rotate-ccw': RotateCcw,
  settings: Settings,
  shield: Shield,
  square: Square,
  'volume-2': Volume2,
  x: X,
} as const;

export type IconName = keyof typeof ICONS;

type Props = {
  name: IconName;
  size?: number;
  /** Defaults to the theme ink. */
  color?: string;
  /** 1.7–2 keeps the stroke reading as a line rather than a filled block. */
  strokeWidth?: number;
  testID?: string;
};

export function Icon({name, size = 18, color, strokeWidth = 1.8, testID}: Props) {
  const theme = useTheme();
  const Glyph = ICONS[name];
  return (
    <Glyph
      testID={testID}
      size={size}
      color={color ?? theme.ink}
      strokeWidth={strokeWidth}
    />
  );
}
