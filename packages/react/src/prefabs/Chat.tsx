import type {
  ChatMessage,
  DataTopicValues,
  ReceivedChatMessage,
  ReceivedChatTranscription
} from '@dtelecom/components-core';
import { setupChat } from '@dtelecom/components-core';
import * as React from 'react';
import { useEffect, useRef } from 'react';
import { useMaybeLayoutContext, useRoomContext } from '../context';
import { cloneSingleChild } from '../utils';
import type { MessageFormatter } from '../components/ChatEntry';
import { ChatEntry } from '../components/ChatEntry';
import type { Participant, Room } from '@dtelecom/livekit-client';
import { LanguageOptions } from './PreJoin';
import { ChatTypeSwitch } from '../components/ChatTypeSwitch';
import clsx from 'clsx';

export type { ChatMessage, ReceivedChatMessage };

/** @public */
export interface ChatProps extends React.HTMLAttributes<HTMLDivElement> {
  messageFormatter?: MessageFormatter;
  chatContext?: IUseChat;
  languageOptions?: LanguageOptions[];
  supportedChatMessageTypes?: ChatMessage['type'][];
}

export interface IUseChat {
  send?: (message: string) => Promise<void>;
  sendTranscription?: (transcription: string, language: string) => Promise<void>;
  chatMessages: ReceivedChatMessage[];
  transcriptions: ReceivedChatTranscription[];
  isSending: boolean;
  addLocalMessage?: (message: string, from: Participant, topic: DataTopicValues, timestamp: number, type: ChatMessage['type'], language?: string, toTranscription?: string) => void;
}

/** @public */
export function useChat(): IUseChat {
  return useRoomChat(useRoomContext());
}

function useRoomChat(room: Room | undefined): IUseChat {
  const [session, setSession] = React.useState<{ room: Room; chat: IUseChat }>();

  React.useEffect(() => {
    if (!room) {
      setSession(undefined);
      return;
    }

    const setup = setupChat(room);
    const { send, sendTranscription, addLocalMessage } = setup;
    setSession({
      room,
      chat: {
        send,
        sendTranscription,
        addLocalMessage,
        chatMessages: [],
        transcriptions: [],
        isSending: false,
      },
    });

    function update(change: Partial<IUseChat>) {
      setSession((current) =>
        current && current.room === room
          ? { room: current.room, chat: { ...current.chat, ...change } }
          : current,
      );
    }

    const subscriptions = [
      setup.isSendingObservable.subscribe((isSending) => update({ isSending })),
      setup.messageObservable.subscribe((chatMessages) => update({ chatMessages })),
      setup.transcriptionObservable.subscribe((transcriptions) => update({ transcriptions })),
    ];
    return () => {
      subscriptions.forEach((subscription) => subscription.unsubscribe());
      setup.destroy();
    };
  }, [room]);

  return session && session.room === room
    ? session.chat
    : { chatMessages: [], transcriptions: [], isSending: false };
}

/**
 * The Chat component adds a basis chat functionality to the LiveKit room. The messages are distributed to all participants
 * in the room. Only users who are in the room at the time of dispatch will receive the message.
 *
 * @example
 * ```tsx
 * <LiveKitRoom>
 *   <Chat />
 * </LiveKitRoom>
 * ```
 * @public
 */
export function Chat({ messageFormatter, chatContext, languageOptions, supportedChatMessageTypes, ...props }: ChatProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const ulRef = React.useRef<HTMLUListElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const room = useRoomContext();
  const internalChat = useRoomChat(chatContext ? undefined : room);
  const { send, chatMessages, transcriptions, isSending } = chatContext ?? internalChat;
  const layoutContext = useMaybeLayoutContext();
  const lastReadMsgAt = React.useRef<ChatMessage['timestamp']>(0);
  const lastReadTranscriptionAt = React.useRef<ChatMessage['timestamp']>(0);
  const [selectedType, setSelectedType] = React.useState<ChatMessage['type']>('text');

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [chatMessages]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (inputRef.current && inputRef.current.value.trim() !== '') {
      if (send) {
        await send(inputRef.current.value);
        inputRef.current.value = '';
        inputRef.current.focus();
      }
    }
  }

  React.useEffect(() => {
    if (ulRef) {
      ulRef.current?.scrollTo({ top: ulRef.current.scrollHeight });
    }
  }, [ulRef, chatMessages]);

  React.useEffect(() => {
    if (!layoutContext) {
      return;
    }

    const messages = chatMessages.filter((msg) => msg.type === 'text');

    if (
      layoutContext.widget.state?.showChat &&
      selectedType === 'text' &&
      messages.length > 0 &&
      lastReadMsgAt.current !== messages[messages.length - 1]?.timestamp
    ) {
      lastReadMsgAt.current = messages[messages.length - 1]?.timestamp;
    }

    const unreadMessageCount = messages.filter(
      (msg) => !lastReadMsgAt.current || msg.timestamp > lastReadMsgAt.current,
    ).length;

    const { widget } = layoutContext;
    if (unreadMessageCount >= 0 && widget.state?.unreadMessages !== unreadMessageCount) {
      widget.dispatch?.({ msg: 'unread_msg', count: unreadMessageCount });
    }

  }, [chatMessages, selectedType, layoutContext?.widget.state?.showChat]);

  React.useEffect(() => {
    if (!layoutContext) {
      return;
    }

    if (
      layoutContext.widget.state?.showChat &&
      transcriptions.length > 0 &&
      selectedType === 'transcription' &&
      lastReadTranscriptionAt.current !== transcriptions[transcriptions.length - 1]?.timestamp
    ) {
      lastReadTranscriptionAt.current = transcriptions[transcriptions.length - 1]?.timestamp;
    }

    const unreadMessageCount = transcriptions.filter(
      (msg) => !lastReadTranscriptionAt.current || msg.timestamp > lastReadTranscriptionAt.current,
    ).length;

    const { widget } = layoutContext;
    if (unreadMessageCount >= 0 && widget.state?.unreadTranscriptions !== unreadMessageCount) {
      widget.dispatch?.({ msg: 'unread_transcription', count: unreadMessageCount });
    }
  }, [transcriptions, selectedType, layoutContext?.widget.state?.showChat]);

  const messagesToRender = React.useMemo(() => {
    if (!supportedChatMessageTypes) {
      return chatMessages;
    }

    if (selectedType === 'text') {
      return chatMessages.filter((msg) => {
        return msg.type === 'text' || !supportedChatMessageTypes?.includes(msg.type);
      });
    }

    return chatMessages.filter((msg) => msg.type === selectedType);
  }, [chatMessages, supportedChatMessageTypes, selectedType]);

  return (
    <div {...props} className={clsx("lk-chat", !layoutContext?.widget.state?.showChat && 'lk-chat-hidden')}>
      <div className="lk-chat-wrapper">
        {!!supportedChatMessageTypes && <ChatTypeSwitch
          selectedType={selectedType}
          onTypeSelect={(type) => setSelectedType(type)}
          supportedChatMessageTypes={supportedChatMessageTypes}
        />}

        <ul
          className="lk-list lk-chat-messages"
          ref={ulRef}
        >
          {props.children
            ? messagesToRender.map((msg, idx) =>
              cloneSingleChild(props.children, {
                entry: msg,
                key: idx,
                messageFormatter,
              }),
            )
            : messagesToRender.map((msg, idx, allMsg) => {
              const hideName = idx >= 1 && allMsg[idx - 1].from === msg.from;
              // If the time delta between two messages is bigger than 60s show timestamp.
              const hideTimestamp = idx >= 1 && msg.timestamp - allMsg[idx - 1].timestamp < 60_000;

              return (
                <ChatEntry
                  key={idx}
                  hideName={hideName}
                  hideTimestamp={hideName === false ? false : hideTimestamp} // If we show the name always show the timestamp as well.
                  entry={msg}
                  messageFormatter={messageFormatter}
                  languageOptions={languageOptions}
                  localIdentity={room.localParticipant?.identity}
                />
              );
            })}
          <div ref={messagesEndRef} />
        </ul>
      </div>
      {selectedType === 'text' ? (
        <form
          className="lk-chat-form"
          onSubmit={handleSubmit}
        >
          <input
            className="lk-form-control lk-chat-form-input"
            disabled={isSending}
            ref={inputRef}
            type="text"
            placeholder="Enter a message..."
          />
          <button
            type="submit"
            className="lk-button lk-chat-form-button"
            disabled={isSending}
          >
            Send
          </button>
        </form>
      ) : (
        <div className="lk-chat-form"/>
      )}

    </div>
  );
}
