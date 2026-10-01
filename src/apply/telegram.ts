// Just enough of the Telegram Bot API for the apply bot: long polling,
// inline buttons, replies and screenshots.

const TG_API = "https://api.telegram.org";

export interface InlineButton {
  text: string;
  callback_data: string;
}

export interface TgMessage {
  message_id: number;
  chat: { id: number };
  text?: string;
  reply_to_message?: { message_id: number };
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; data?: string; message?: TgMessage };
}

export class Telegram {
  constructor(private readonly token: string) {}

  private async call<T>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
    const isForm = body instanceof FormData;
    const res = await fetch(`${TG_API}/bot${this.token}/${method}`, {
      method: "POST",
      headers: isForm ? undefined : { "Content-Type": "application/json" },
      body: isForm ? body : JSON.stringify(body),
    });
    const data = (await res.json()) as { ok: boolean; result: T; description?: string };
    if (!data.ok) throw new Error(`telegram ${method} failed: ${data.description ?? res.status}`);
    return data.result;
  }

  getUpdates(offset: number, timeoutSec = 50): Promise<TgUpdate[]> {
    return this.call("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] });
  }

  async send(chatId: string, html: string, buttons?: InlineButton[][]): Promise<number> {
    const msg = await this.call<TgMessage>("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
    });
    return msg.message_id;
  }

  // Sent as a document so Telegram doesn't downscale the tall form screenshot.
  async sendScreenshot(chatId: string, png: Buffer, caption: string): Promise<number> {
    const form = new FormData();
    form.set("chat_id", chatId);
    form.set("caption", caption);
    form.set("document", new Blob([new Uint8Array(png)], { type: "image/png" }), "application.png");
    const msg = await this.call<TgMessage>("sendDocument", form);
    return msg.message_id;
  }

  answerCallback(id: string, text?: string): Promise<boolean> {
    return this.call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
  }

  clearButtons(chatId: string, messageId: number): Promise<unknown> {
    return this.call("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    }).catch(() => undefined);
  }
}
