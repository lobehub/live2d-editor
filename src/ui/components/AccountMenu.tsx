import { Avatar, Flexbox, Popover, Skeleton, Text } from '@lobehub/ui';
import { ChevronsUpDown, LogIn, LogOut, Settings } from 'lucide-react';
import { useState } from 'react';

import { signInUrl } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { t } from '../i18n.ts';
import { SettingsModal } from './SettingsModal.tsx';

const row = { alignItems: 'center', background: 'transparent', border: 0, borderRadius: 6, color: 'inherit', cursor: 'pointer', display: 'flex', font: 'inherit', gap: 8, padding: '6px 8px', textAlign: 'left', width: '100%' } as const;

function Row({ icon, name, onClick }: { icon: React.ReactNode; name: string; onClick: () => void }) {
  return (
    <button data-space={name} onClick={onClick} style={row} type="button">
      {icon}
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
    </button>
  );
}

/**
 * The one place for who you are, at the bottom of the left panel: the account, settings and sign-out.
 */
export function AccountMenu() {
  const account = useAccount();
  const { user } = account;
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  if (account.session === 'loading') return <Flexbox align={'center'} data-testid="account-skeleton" gap={8} horizontal style={{ padding: '5px 8px' }}><Skeleton.Avatar size={26} /><Skeleton.Text rows={1} width={'50%'} /></Flexbox>;
  const name = user?.name ?? user?.email ?? t('account.guest');

  const content = (
    <Flexbox data-testid="account-menu" gap={2} style={{ width: 276 }}>
      {user ? (
        <>
          <Flexbox style={{ padding: '4px 8px' }}>
            <Text ellipsis weight={600}>{name}</Text>
            {user.name && user.email && <Text ellipsis fontSize={12} type={'secondary'}>{user.email}</Text>}
          </Flexbox>
        </>
      ) : (
        <Row icon={<LogIn size={16} />} name={t('account.signIn')} onClick={() => { location.href = signInUrl(location.pathname + location.search); }} />
      )}
      <div role="separator" style={{ borderTop: '1px solid var(--lobe-color-border, rgba(128,128,128,.25))', margin: '4px 0' }} />
      <Row icon={<Settings size={16} />} name={t('account.settings')} onClick={() => { setOpen(false); setSettings(true); }} />
      {user && <Row icon={<LogOut size={16} />} name={t('account.signOut')} onClick={() => { setOpen(false); void account.signOutNow(); }} />}
    </Flexbox>
  );

  return (
    <>
      <Popover content={content} onOpenChange={setOpen} open={open} placement={'topLeft'} trigger={'click'}>
        <button aria-label={name} data-testid="account-trigger" style={{ ...row, gap: 8, padding: '5px 8px' }} type="button">
          {user ? <Avatar avatar={user.image ?? undefined} shape={'circle'} size={26} title={name} /> : <Settings size={16} />}
          <span style={{ flex: 1, lineHeight: 1.25, minWidth: 0 }}>
            <Text ellipsis fontSize={13} weight={600}>{user ? name : t('account.settings')}</Text>
            {user?.name && user.email && <Text ellipsis fontSize={11} type={'secondary'}>{user.email}</Text>}
          </span>
          <ChevronsUpDown size={14} style={{ opacity: 0.6 }} />
        </button>
      </Popover>
      <SettingsModal onClose={() => setSettings(false)} open={settings} />
    </>
  );
}
