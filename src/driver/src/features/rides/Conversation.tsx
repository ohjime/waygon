import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import type { DriverRepository } from '../../core/repositories/driver'
import type { Ride } from '../../core/models/rides'
import { Action, Field, Link, Problem, Sheet } from '../../core/ui/controls'
import { Rating } from '../../core/ui/Rating'
import { styles } from '../../core/ui/styles'
import { useRead, useWrite } from '../../core/ui/useRequest'

export function Conversation({
  repository,
  driverId,
  ride,
  expire,
  close,
  connected,
}: {
  repository: DriverRepository
  driverId: string
  ride: Ride
  expire: () => void
  close: () => void
  connected: boolean
}) {
  const { id, messages } = ride
  const [text, draft] = useState('')
  const [rated, confirm] = useState(false)
  const [rating, wait] = useState(false)
  const [delivered, sent] = useState(false)
  const [hide, ask] = useState(false)
  const load = useCallback(
    async () => ({ data: await repository.messages(id, driverId), count: messages }),
    [repository, id, driverId, messages],
  )
  const read = useRead(load, expire, connected, driverId + '/' + id)
  const write = useWrite<void>(repository.requestId, expire)
  const data = read.value?.data
  const closeRequest = () => {
    if (hide) ask(false)
    else if (text.trim() || write.retry) ask(true)
    else close()
  }
  return (
    <Sheet title={'Dispatch · ' + id} onClose={closeRequest} busy={write.busy || rating}>
      {hide ? (
        <>
          <Text style={styles.text}>
            {write.retry ? 'Send unconfirmed. Check the thread before sending again.' : 'Discard this draft?'}
          </Text>
          <Action label="Keep editing" onPress={() => ask(false)} />
          <Action label={write.retry ? 'Close thread' : 'Discard draft'} tone="secondary" onPress={close} />
        </>
      ) : (
        <>
          <View style={styles.line}>
            <Text style={[styles.small, styles.grow]}>Private to this assignment</Text>
            <Link label="Reload messages" onPress={read.refresh} disabled={!connected || read.busy} />
          </View>
          {!connected && <Problem message="Reconnect to send or refresh." />}
          <Problem message={read.error} />
          {read.busy && !data && <Text style={styles.small}>Loading messages…</Text>}
          {data?.messages.length === 0 && <Text style={styles.text}>No messages yet.</Text>}
          {data?.messages.map((m) => (
            <View
              key={m.id}
              style={[
                styles.notice,
                {
                  maxWidth: '92%',
                  alignSelf: m.fromDriver ? 'flex-end' : 'flex-start',
                  backgroundColor: m.fromDriver ? '#dcf4ec' : '#e7eff3',
                },
              ]}
            >
              <Text style={styles.label}>
                {m.fromDriver ? 'You' : 'Dispatch'} ·{' '}
                {new Date(m.at).toLocaleString('en-CA', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </Text>
              <Text style={styles.text} selectable>
                {m.body}
              </Text>
            </View>
          ))}
          <Field
            label="Message to dispatch"
            multiline
            maxLength={1000}
            editable={!write.locked}
            value={text}
            onChangeText={(t) => {
              sent(false)
              draft(t)
            }}
          />
          <Problem message={write.error} />
          {delivered && (
            <Text style={styles.tag} accessibilityLiveRegion="polite">
              Message sent
            </Text>
          )}
          <Action
            label={write.retry ? 'Retry message' : 'Send to dispatch'}
            disabled={!connected || !text.trim() || write.busy}
            onPress={
              write.retry ??
              (() =>
                write.save(
                  (key) => repository.message(id, driverId, text, key),
                  () => {
                    draft('')
                    sent(true)
                    read.refresh()
                  },
                ))
            }
          />
          {ride.progress === 'completed' &&
            data &&
            (rated || data.ratings.some((r) => r.byDriver) ? (
              <Text style={styles.tag}>Rating submitted</Text>
            ) : (
              <Rating
                repository={repository}
                driverId={driverId}
                id={id}
                expire={expire}
                onBusy={wait}
                connected={connected}
                onRated={() => confirm(true)}
              />
            ))}
        </>
      )}
    </Sheet>
  )
}
