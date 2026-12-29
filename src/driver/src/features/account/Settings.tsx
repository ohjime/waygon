import Constants from 'expo-constants'
import { useState, type ReactNode } from 'react'
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { dial } from '../../core/clients/actions'
import { labels, type Mode } from '../../core/models/connection'
import { telephone, type Profile } from '../../core/models/driver'
import { appearances, useTheme, type AppearanceChoice } from '../../core/ui/Appearance'
import { Action, Link, Problem, Sheet } from '../../core/ui/controls'
import { Avatar, Header, Icon, Page, type SymbolName } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'

type RowProps = {
  icon: SymbolName
  title: string
  value?: string
  onPress?: () => void
  danger?: boolean
  selected?: boolean
}
function Row({ icon, title, value, onPress, danger, selected }: RowProps) {
  const { palette: c } = useTheme()
  const color = danger ? c.error : icon === 'star' ? c.star : c.primary
  const checked = selected !== undefined
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      android_ripple={{ color: c.line }}
      accessibilityRole={checked ? 'radio' : onPress ? 'button' : 'text'}
      accessibilityLabel={title}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityState={checked ? { checked: selected } : undefined}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: c.soft }]}
    >
      <View style={[s.tile, { backgroundColor: danger ? c.caution : c.tint }]}>
        <Icon name={icon} color={color} size={19} />
      </View>
      <View style={[s.rowBody, { borderColor: c.line }]}>
        <View style={s.rowText}>
          <Text style={[s.rowTitle, { color: danger ? c.error : c.navy }]}>{title}</Text>
          {!!value && <Text style={[s.value, { color: c.muted }]}>{value}</Text>}
        </View>
        {checked
          ? selected && <Icon name="check" size={20} color={c.primary} />
          : !!onPress && !danger && <Icon name="next" size={15} color={c.subtle} />}
      </View>
    </Pressable>
  )
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  const { palette: c } = useTheme()
  return (
    <View style={[s.group, { backgroundColor: c.field }]}>
      {!!title && (
        <Text accessibilityRole="header" style={[s.heading, { color: c.navy }]}>
          {title}
        </Text>
      )}
      {children}
    </View>
  )
}

const navigation = { system: 'Default maps', google: 'Google Maps', waze: 'Waze' }
const symbols: Record<AppearanceChoice, SymbolName> = { auto: 'system', light: 'sun', dark: 'moon' }
export type Destination = 'history' | 'ratings' | 'profile' | 'directions' | 'reminders'
type Props = {
  mode: Mode
  profile?: Profile
  signOut: () => void
  close: () => void
  open: (screen: Destination) => void
  error: string
  status: string
  reload: () => void
  examples: ReactNode
  children: ReactNode
}

export function Settings({
  mode,
  profile,
  signOut,
  close,
  open,
  error,
  status,
  reload,
  examples,
  children,
}: Props) {
  const { palette: c, choice, choose, error: themeError } = useTheme()
  const styles = useStyles()
  const [panel, show] = useState<'theme' | 'support' | 'about' | 'delete'>()
  const [issue, report] = useState('')
  const name = profile ? [profile.contact.name, profile.contact.lastName].filter(Boolean).join(' ') : ''
  const version = Constants.expoConfig?.version
  const mock = __DEV__ && mode === 'mock'
  function launch(action: () => Promise<void>) {
    report('')
    action().catch(() => report('This phone could not open the app. Check your device settings.'))
  }
  function dismiss() {
    report('')
    show(undefined)
  }
  return (
    <Page close={close}>
      <Header title="Settings" back={close} />
      <ScrollView contentContainerStyle={s.content}>
        {profile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="My profile"
            accessibilityHint="Edit contact details or select a vehicle"
            accessibilityValue={{ text: name }}
            android_ripple={{ color: c.line }}
            style={({ pressed }) => [s.profile, { backgroundColor: pressed ? c.soft : c.field }]}
            onPress={() => open('profile')}
          >
            <Avatar name={name} size={56} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.title}>{name}</Text>
              <Text style={styles.small}>{profile.contact.email || profile.username}</Text>
              {!!profile.contact.phone && <Text style={styles.small}>{profile.contact.phone}</Text>}
            </View>
            <Icon name="next" color={c.subtle} size={17} />
          </Pressable>
        ) : (
          !error && <Text style={styles.small}>Loading profile…</Text>
        )}
        {!!error && (
          <View style={styles.card}>
            <Problem message={error} />
            <Action tone="secondary" label="Reload profile" onPress={reload} />
          </View>
        )}
        {!!status && (
          <Text accessibilityLiveRegion="polite" style={styles.tag}>
            {status}
          </Text>
        )}
        {profile && (
          <Group title="Driver info">
            <Row title="Ride history" icon="history" onPress={() => open('history')} />
            <Row title="Ratings" icon="star" onPress={() => open('ratings')} />
            <Row title="Delete account" icon="cancel" danger onPress={() => show('delete')} />
          </Group>
        )}
        <Group title="Preferences">
          {profile && (
            <Row
              title="Directions"
              icon="directions"
              value={navigation[profile.preferences.navigation]}
              onPress={() => open('directions')}
            />
          )}
          <Row title="Appearance" icon="contrast" value={appearances[choice]} onPress={() => show('theme')} />
          {!mock && <Row title="App settings" icon="settings" onPress={() => launch(Linking.openSettings)} />}
          {profile && (
            <Row
              title="Ride reminders"
              icon="bell"
              value={profile.preferences.reminders ? profile.reminderMinutes + ' min before' : 'Off'}
              onPress={() => open('reminders')}
            />
          )}
          {profile && <Row title="Contact dispatch" icon="dispatch" onPress={() => show('support')} />}
          <Row title="About Waygon" icon="info" onPress={() => show('about')} />
          {!!version && <Row title="App version" icon="number" value={version} />}
        </Group>
        {!panel && <Problem message={issue} />}
        <Group>
          <Row title="Sign out" icon="exit" danger onPress={signOut} />
        </Group>
        {examples}
        <Text style={[styles.label, { textAlign: 'center' }]}>
          {mode === 'production' ? 'Signed in to api.waygon.dev' : 'Waygon Driver · ' + labels[mode]}
        </Text>
      </ScrollView>
      {panel === 'theme' && (
        <Sheet title="Appearance" onClose={dismiss}>
          <Group>
            {(Object.keys(appearances) as AppearanceChoice[]).map((id) => (
              <Row
                key={id}
                title={appearances[id]}
                icon={symbols[id]}
                selected={choice === id}
                onPress={() => choose(id)}
              />
            ))}
          </Group>
          <Text style={styles.small}>
            System follows the light or dark appearance of this {Platform.OS === 'ios' ? 'iPhone' : 'device'}.
          </Text>
          <Problem message={themeError} />
        </Sheet>
      )}
      {panel === 'about' && (
        <Sheet title="About Waygon" onClose={dismiss}>
          <Text style={styles.title}>Waygon Driver{version ? ' · ' + version : ''}</Text>
          <Text style={styles.text}>
            Manage assigned rides, update Dispatch at each stop and review completed trips. Pickup times use
            Edmonton time.
          </Text>
          {!!profile && <Text style={styles.small}>{profile.company}</Text>}
          <Text style={styles.small}>
            Local map contains information licensed under the Open Government Licence – City of Edmonton.
          </Text>
          <Text style={styles.small}>
            Adapted from Statistics Canada, National Road Network, Alberta, edition 17.0 (2024). This does not
            constitute an endorsement by Statistics Canada of this product.
          </Text>
        </Sheet>
      )}
      {(panel === 'support' || panel === 'delete') && profile && (
        <Sheet title={panel === 'delete' ? 'Delete account' : 'Contact dispatch'} onClose={dismiss}>
          {panel === 'delete' && (
            <Text style={styles.text}>
              Your fleet manages this account. Contact your fleet administrator to request deletion. Signing
              out keeps your account and unsent trip updates.
            </Text>
          )}
          <Text style={styles.title}>{profile.company}</Text>
          {telephone(profile.companyPhone) && !mock ? (
            <>
              <Text selectable style={styles.text}>
                {profile.companyPhone}
              </Text>
              <Link label="Call dispatch" onPress={() => launch(() => dial(profile.companyPhone))} />
            </>
          ) : (
            <Text style={styles.small}>No dispatch phone number is available.</Text>
          )}
          <Text style={styles.small}>
            For questions about a ride, open it in My Rides and tap the message button to contact Dispatch.
          </Text>
          <Problem message={issue} />
        </Sheet>
      )}
      {children}
    </Page>
  )
}

const s = StyleSheet.create({
  content: { padding: 15, paddingBottom: 30, gap: 15, width: '100%', maxWidth: 620, alignSelf: 'center' },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 18,
    overflow: 'hidden',
    padding: 16,
  },
  group: { borderRadius: 18, overflow: 'hidden' },
  heading: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.5,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
  },
  row: { flexDirection: 'row', gap: 13, paddingLeft: 16, alignItems: 'center' },
  tile: { width: 32, height: 32, justifyContent: 'center', alignItems: 'center', borderRadius: 10 },
  rowBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 57,
    gap: 9,
    paddingRight: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowText: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  rowTitle: { fontWeight: '600', fontSize: 16 },
  value: { fontSize: 14 },
})
