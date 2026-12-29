import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCallback, useRef, useState, type ComponentRef } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { dial } from '../../core/clients/actions'
import { telephone } from '../../core/models/driver'
import type { DriverRepository } from '../../core/repositories/driver'
import type { Ride } from '../../core/models/rides'
import { useTheme } from '../../core/ui/Appearance'
import { Action, Problem, Sheet } from '../../core/ui/controls'
import { Header, Icon, IconButton, Page } from '../../core/ui/Navigation'
import { Rating } from '../../core/ui/Rating'
import { useStyles } from '../../core/ui/styles'
import { useRead, useWrite } from '../../core/ui/useRequest'

type Props = {
  repository: DriverRepository
  driverId: string
  ride: Ride
  expire: () => void
  close: () => void
  connected: boolean
  dispatchPhone?: string
}

export function Conversation({ repository, driverId, ride, expire, close, connected, dispatchPhone }: Props) {
  const insets = useSafeAreaInsets()
  const { id, messages } = ride
  const { palette: c } = useTheme()
  const styles = useStyles()
  const [text, draft] = useState('')
  const [rated, confirm] = useState(false)
  const [rating, wait] = useState(false)
  const [delivered, sent] = useState(false)
  const [hide, ask] = useState(false)
  const [error, warn] = useState('')
  const list = useRef<ComponentRef<typeof ScrollView>>(null)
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
  const disabled = !connected || !text.trim() || write.busy
  function send() {
    return write.save(
      (key) => repository.message(id, driverId, text, key),
      () => {
        draft('')
        sent(true)
        read.refresh()
      },
    )
  }
  return (
    <Page close={closeRequest} busy={write.busy || rating}>
      <Header
        title="Dispatch"
        back={closeRequest}
        busy={write.busy || rating}
        right={
          <View style={{ flexDirection: 'row' }}>
            {!!dispatchPhone && !!telephone(dispatchPhone) && (
              <IconButton
                name="phone"
                label="Call dispatch"
                size={20}
                filled
                onPress={() => dial(dispatchPhone).catch(() => warn('Could not open the phone app.'))}
              />
            )}
            <IconButton
              name="refresh"
              label="Reload messages"
              size={20}
              onPress={read.refresh}
              disabled={!connected || read.busy}
            />
          </View>
        }
      >
        <View style={styles.line}>
          <View style={[s.avatar, { backgroundColor: c.tint }]}>
            <Icon name="dispatch" color={c.primary} />
          </View>
          <View style={styles.grow}>
            <Text accessibilityRole="header" style={styles.title}>
              Dispatch
            </Text>
            <Text style={styles.label}>{id}</Text>
          </View>
        </View>
      </Header>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.grow}>
        <ScrollView
          ref={list}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={s.thread}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        >
          <Text style={[styles.label, { textAlign: 'center' }]}>Private to this assignment</Text>
          {!connected && <Problem message="Reconnect to send or refresh." />}
          <Problem message={error || read.error} />
          {read.busy && !data && <Text style={styles.small}>Loading messages…</Text>}
          {data?.messages.length === 0 && (
            <Text style={[styles.small, { textAlign: 'center' }]}>No messages yet.</Text>
          )}
          {data?.messages.map((m) => (
            <View
              key={m.id}
              style={[
                s.bubble,
                m.fromDriver
                  ? { backgroundColor: c.tint, alignSelf: 'flex-end', borderBottomRightRadius: 4 }
                  : { backgroundColor: c.field, alignSelf: 'flex-start', borderBottomLeftRadius: 4 },
              ]}
            >
              <Text style={styles.text} selectable>
                {m.body}
              </Text>
              <Text style={styles.label}>
                {m.fromDriver ? 'You' : 'Dispatch'} ·{' '}
                {new Date(m.at).toLocaleString('en-CA', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </Text>
            </View>
          ))}
          {delivered && (
            <Text style={[styles.tag, { textAlign: 'right' }]} accessibilityLiveRegion="polite">
              Message sent
            </Text>
          )}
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
        </ScrollView>
        <View style={[s.footer, { backgroundColor: c.field, borderColor: c.line }]}>
          <Problem message={write.error} />
          <View style={s.compose}>
            <TextInput
              accessibilityLabel="Message to dispatch"
              placeholder="Message Dispatch…"
              placeholderTextColor={c.muted}
              selectionColor={c.primary}
              style={[s.input, { color: c.navy, backgroundColor: c.soft }]}
              multiline
              maxLength={1000}
              editable={!write.locked}
              value={text}
              onChangeText={(t) => {
                sent(false)
                draft(t)
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={write.retry ? 'Retry message' : 'Send to dispatch'}
              accessibilityState={{ disabled, busy: write.busy }}
              style={({ pressed }) => [
                s.send,
                { backgroundColor: disabled ? c.soft : c.primary },
                pressed && styles.pressed,
              ]}
              onPress={write.retry ?? send}
              disabled={disabled}
            >
              <Icon name={write.retry ? 'refresh' : 'send'} color={disabled ? c.subtle : c.onPrimary} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
      {hide && (
        <Sheet title="Close thread?" onClose={() => ask(false)}>
          <Text style={styles.text}>
            {write.retry ? 'Send unconfirmed. Check the thread before sending again.' : 'Discard this draft?'}
          </Text>
          <Action label="Keep editing" onPress={() => ask(false)} />
          <Action label={write.retry ? 'Close thread' : 'Discard draft'} tone="secondary" onPress={close} />
        </Sheet>
      )}
    </Page>
  )
}

const s = StyleSheet.create({
  avatar: { width: 38, height: 38, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  thread: { flexGrow: 1, gap: 12, padding: 16 },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 4, maxWidth: '88%' },
  footer: { paddingHorizontal: 13, paddingVertical: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  compose: { flexDirection: 'row', alignItems: 'flex-end', gap: 9 },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 126,
    borderRadius: 23,
    fontSize: 16,
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  send: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
})
