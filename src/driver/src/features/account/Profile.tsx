import { useState } from 'react'
import { Text, View } from 'react-native'
import { dial } from '../../core/clients/actions'
import { telephone, type Profile as Data } from '../../core/models/driver'
import type { DriverRepository } from '../../core/repositories/driver'
import { Action, Choices, Field, Link, Problem, Sheet, Toggle } from '../../core/ui/controls'
import { useWrite } from '../../core/ui/useRequest'
import { useStyles } from '../../core/ui/styles'
import { Push, type useAlerts } from './Push'

type Props = {
  section: 'profile' | 'directions' | 'reminders'
  repository: DriverRepository
  profile: Data
  mock: boolean
  online: boolean
  expire: () => void
  close: () => void
  reload: () => void
  saved: (profile: Data) => void
  alerts: ReturnType<typeof useAlerts>
}

export function Profile({
  section,
  repository,
  profile,
  mock,
  online,
  expire,
  close,
  reload,
  saved,
  alerts,
}: Props) {
  const styles = useStyles()
  const [contact, set] = useState(profile.contact)
  const [prefs, select] = useState(profile.preferences)
  const [discard, ask] = useState(false)
  const [callError, warn] = useState('')
  const write = useWrite<Data>(repository.requestId, expire)
  const changed =
    JSON.stringify(contact) !== JSON.stringify(profile.contact) ||
    JSON.stringify(prefs) !== JSON.stringify(profile.preferences)
  const vehicleMissing = !!prefs.vehicleId && !profile.vehicles.some((v) => v.id === prefs.vehicleId)
  const vehicleChanged = prefs.vehicleId !== profile.preferences.vehicleId
  const disabled = write.locked || alerts.busy || discard
  const closeRequest = () => {
    if (discard) ask(false)
    else if (changed || write.retry) ask(true)
    else close()
  }
  function save() {
    return write.save((key) => repository.update({ ...profile, contact, preferences: prefs }, key), saved)
  }
  return (
    <Sheet
      title={{ profile: 'My profile', directions: 'Directions', reminders: 'Ride reminders' }[section]}
      onClose={closeRequest}
      busy={write.busy || alerts.busy}
    >
      {discard ? (
        <View style={styles.options}>
          <Text style={styles.text}>
            {write.retry
              ? 'Save unconfirmed. Check your profile again after closing.'
              : 'Discard changes to your profile?'}
          </Text>
          <Action label="Keep editing" onPress={() => ask(false)} />
          <Action
            label={write.retry ? 'Close and check later' : 'Discard changes'}
            tone="secondary"
            onPress={close}
          />
        </View>
      ) : (
        <>
          {section === 'profile' && (
            <>
              <View style={styles.options}>
                <Text style={styles.title}>{profile.company}</Text>
                <Text style={styles.small}>Signed in as {profile.username}</Text>
                {!mock && !!telephone(profile.companyPhone) && (
                  <Link
                    label="Call dispatch"
                    onPress={() =>
                      dial(profile.companyPhone).catch(() => warn('Could not open the phone app.'))
                    }
                  />
                )}
                <Problem message={callError} />
              </View>
              <Field
                label="First name"
                value={contact.name}
                maxLength={120}
                editable={!disabled}
                onChangeText={(name) => set({ ...contact, name })}
              />
              <Field
                label="Last name"
                value={contact.lastName ?? ''}
                maxLength={80}
                editable={!disabled}
                onChangeText={(lastName) => set({ ...contact, lastName })}
              />
              <Field
                label="Phone"
                keyboardType="phone-pad"
                value={contact.phone ?? ''}
                maxLength={32}
                editable={!disabled}
                onChangeText={(phone) => set({ ...contact, phone })}
              />
              {!!contact.email && <Text style={styles.small}>{contact.email} · Managed by Dispatch</Text>}
              <View style={styles.rule} />
              <Choices
                label={profile.permissions.requireVehicle ? 'Vehicle required to go online' : 'Vehicle'}
                disabled={online || disabled}
                value={prefs.vehicleId ?? ''}
                choices={[
                  ['', 'No vehicle'],
                  ...profile.vehicles.map((v) => [v.id, v.name + ' · ' + v.capacity + ' seats'] as const),
                ]}
                onChange={(id) => select({ ...prefs, vehicleId: id || undefined })}
              />
              {online && <Text style={styles.small}>Go offline before switching vehicles.</Text>}
              {vehicleMissing && (
                <Problem message="This vehicle is unavailable. Select another or ask Dispatch." />
              )}
            </>
          )}
          {section === 'directions' && (
            <>
              <Text style={styles.text}>Choose the app that opens when you tap Navigate on a ride.</Text>
              <Choices
                label="Navigation"
                value={prefs.navigation}
                choices={[
                  ['system', 'Default maps'],
                  ['google', 'Google Maps'],
                  ['waze', 'Waze'],
                ]}
                disabled={disabled}
                onChange={(navigation) => select({ ...prefs, navigation })}
              />
            </>
          )}
          {section === 'reminders' && (
            <>
              <Toggle
                label={'Pickup reminders · ' + profile.reminderMinutes + ' min before pickup'}
                checked={prefs.reminders}
                disabled={disabled}
                onChange={(reminders) => select({ ...prefs, reminders })}
              />
              {!!contact.email && (
                <Toggle
                  label="Email me assignments and pickup reminders"
                  checked={!!prefs.emailAlerts}
                  disabled={disabled}
                  onChange={(emailAlerts) => select({ ...prefs, emailAlerts })}
                />
              )}
              {!!contact.email && (
                <Text style={styles.small}>
                  Uses the address in your profile when fleet email is enabled. Turn on pickup reminders to
                  receive them by email.
                </Text>
              )}
            </>
          )}
          <Problem message={write.error} />
          {write.error && !write.retry && <Link label="Reload saved profile" onPress={reload} />}
          <Action
            label={
              write.busy
                ? 'Saving…'
                : write.retry
                  ? 'Retry save'
                  : section === 'profile'
                    ? 'Save profile'
                    : 'Save preferences'
            }
            disabled={
              write.busy ||
              alerts.busy ||
              (!write.retry &&
                (!changed ||
                  !contact.name.trim() ||
                  (section === 'profile' && vehicleMissing) ||
                  (online && vehicleChanged)))
            }
            onPress={write.retry ?? save}
          />
          {section === 'reminders' && (
            <>
              <View style={styles.rule} />
              <Push alerts={alerts} />
            </>
          )}
        </>
      )}
    </Sheet>
  )
}
