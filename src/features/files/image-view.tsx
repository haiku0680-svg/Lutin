import { ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { EmptyState } from '@/ui/states';

/** En dessous de cette taille (en pixels), une image matricielle est agrandie pour être lisible. */
const TINY = 64;
/** Taille visée, en pixels, pour une image agrandie. */
const TINY_TARGET = 192;

export interface ImageDimensions {
  width: number;
  height: number;
}

/** Facteur entier d'agrandissement d'une petite image : une icône de 16 px se regarde à 192 px. */
function pixelZoom({ width, height }: ImageDimensions): number {
  const longest = Math.max(width, height);
  if (longest === 0 || longest > TINY) return 1;
  return Math.max(1, Math.min(12, Math.floor(TINY_TARGET / longest)));
}

interface ImageViewProps {
  blob: Blob;
  /** Nom du fichier, pour le texte alternatif. */
  name: string;
  /** Image vectorielle : elle s'agrandit sans perte, et n'a pas toujours de taille propre. */
  vector: boolean;
  /** Dimensions réelles d'une image matricielle, une fois connues. */
  onDimensions: (dimensions: ImageDimensions | null) => void;
}

/** Aperçu d'une image, centrée sur la trame de points, jamais plus grande que la place disponible. */
export function ImageView({ blob, name, vector, onDimensions }: ImageViewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [natural, setNatural] = useState<ImageDimensions | null>(null);

  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    setBroken(false);
    // L'adresse retient le contenu en mémoire tant qu'elle n'est pas révoquée.
    return () => URL.revokeObjectURL(next);
  }, [blob]);

  if (broken) {
    return (
      <EmptyState
        compact
        icon={<ImageOff />}
        title="Image illisible"
        description="Le contenu de ce fichier n’a pas pu être affiché comme une image."
      />
    );
  }

  const zoom = !vector && natural ? pixelZoom(natural) : 1;
  return (
    <div className="files-image grid-dots scroll" role="group" aria-label={`Image ${name}`} tabIndex={0}>
      {url ? (
        <img
          className="files-image-content"
          src={url}
          alt={name}
          draggable={false}
          data-vector={vector || undefined}
          data-pixelated={zoom > 1 || undefined}
          style={zoom > 1 && natural ? { width: natural.width * zoom, height: natural.height * zoom } : undefined}
          onLoad={(event) => {
            const dimensions = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
            setNatural(dimensions);
            // Une image vectorielle sans taille déclarée annonce des dimensions par défaut, sans intérêt.
            onDimensions(vector ? null : dimensions);
          }}
          onError={() => {
            setBroken(true);
            onDimensions(null);
          }}
        />
      ) : null}
    </div>
  );
}
