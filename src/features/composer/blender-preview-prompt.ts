const BLENDER = /\bblender\b|\.blend\b/i;
const VISUAL_PREVIEW = /\b(?:aper(?:ç|c)u|preview|rendu|render|image|capture|screenshot)\b/i;

/** Makes an explicit visual preview request render an inline project image instead of opening the GUI. */
export function withBlenderPreviewInstruction(text: string): string {
  if (!BLENDER.test(text) || !VISUAL_PREVIEW.test(text)) return text;
  return [
    text,
    '',
    '[Consigne Lutin pour cet apercu Blender]',
    'L’utilisateur demande une image de prévisualisation. Ne lance pas l’interface graphique Blender et n’ouvre pas le fichier dans l’application.',
    'Utilise le rendu non interactif disponible pour produire une image PNG dans le dossier du projet. Termine en intégrant cette image à ta réponse Markdown avec son chemin relatif, par exemple ![Aperçu](renders/preview.png), afin que Lutin l’affiche directement dans le fil.',
    'Si aucun rendu non interactif ni outil image n’est disponible, explique la limite et demande avant d’ouvrir une application de bureau.',
  ].join('\n');
}
