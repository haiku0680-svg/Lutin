import {
  File,
  FileArchive,
  FileBraces,
  FileCode,
  FileCog,
  FileDigit,
  FileHeadphone,
  FileImage,
  FileKey,
  FileLock,
  FilePlay,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileType,
  Folder,
  FolderOpen,
  type LucideIcon,
} from 'lucide-react';
import { memo } from 'react';
import { iconKindFor, type IconKind } from '@/features/files/file-kind';

const ICONS: Record<IconKind, LucideIcon> = {
  file: File,
  code: FileCode,
  data: FileBraces,
  config: FileCog,
  text: FileText,
  image: FileImage,
  shell: FileTerminal,
  lock: FileLock,
  secret: FileKey,
  archive: FileArchive,
  audio: FileHeadphone,
  video: FilePlay,
  font: FileType,
  table: FileSpreadsheet,
  binary: FileDigit,
};

interface FileIconProps {
  path: string;
  type: 'file' | 'directory';
  /** Dossier déplié. */
  open?: boolean;
}

/** Icône d'une entrée : un dossier (ouvert ou fermé), ou un fichier selon sa famille. */
export const FileIcon = memo(function FileIcon({ path, type, open = false }: FileIconProps) {
  const Icon = type === 'directory' ? (open ? FolderOpen : Folder) : ICONS[iconKindFor(path)];
  return <Icon className="files-icon" data-type={type} aria-hidden="true" />;
});
