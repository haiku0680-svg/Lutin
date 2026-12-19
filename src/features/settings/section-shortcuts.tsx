import { AtSign, CornerDownLeft, SquareSlash, Terminal, WrapText, type LucideIcon } from 'lucide-react';
import { SectionPage } from '@/features/settings/section-layout';
import { COMPOSER_SHORTCUTS, groupShortcuts, type ShortcutGroup } from '@/features/settings/shortcut-groups';
import { APP_ACTIONS } from '@/state/actions';
import { Kbd } from '@/ui/badge';

// Le registre des actions est fixe : le tableau se calcule une fois.
const GROUPS: readonly ShortcutGroup[] = [...groupShortcuts(APP_ACTIONS), COMPOSER_SHORTCUTS];

const PALETTE_KEYS = APP_ACTIONS.find((action) => action.id === 'palette.open')?.keys;

const COMPOSER_ICONS: Record<string, LucideIcon> = {
  'composer.send': CornerDownLeft,
  'composer.newline': WrapText,
  'composer.command': SquareSlash,
  'composer.mention': AtSign,
  'composer.shell': Terminal,
};

/** Même icône que dans la palette de commandes, pour reconnaître l'action d'un coup d'œil. */
function iconFor(id: string): LucideIcon | undefined {
  return APP_ACTIONS.find((action) => action.id === id)?.icon ?? COMPOSER_ICONS[id];
}

/** Section « Raccourcis clavier » : le tableau des raccourcis, construit depuis le registre des actions. */
export function ShortcutsSection() {
  return (
    <SectionPage
      title="Raccourcis clavier"
      lead={
        <>
          Lutin se pilote au clavier. Toutes ses actions, avec ou sans raccourci, se retrouvent dans la palette de
          commandes
          {PALETTE_KEYS ? (
            <>
              {' '}
              (<Kbd keys={PALETTE_KEYS} />)
            </>
          ) : null}
          .
        </>
      }
    >
      <div className="settings-card">
        <table className="settings-keys" aria-label="Raccourcis clavier">
          <thead>
            <tr>
              <th scope="col" className="label">
                Action
              </th>
              <th scope="col" className="label">
                Raccourci
              </th>
            </tr>
          </thead>
          {GROUPS.map((group) => (
            <tbody key={group.id}>
              <tr className="settings-keys-group">
                <th scope="rowgroup" colSpan={2} className="label">
                  {group.title}
                </th>
              </tr>
              {group.rows.map((row) => {
                const Icon = iconFor(row.id);
                return (
                  <tr key={row.id}>
                    <th scope="row">
                      <span className="settings-keys-action">
                        {Icon ? <Icon aria-hidden="true" /> : null}
                        <span>{row.title}</span>
                        {row.note ? <span className="settings-keys-note">{row.note}</span> : null}
                      </span>
                    </th>
                    <td>
                      <Kbd keys={row.keys} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </SectionPage>
  );
}
