// The shapes of the API's responses. The UI uses these types too.

export interface Feed {
  id: number;
  url: string;
  title: string;
  created_at: number;
}

// A newsletter or article from the inbox that waits for the next newspaper.
export interface PendingEmail {
  id: string;
  sender: string;
  subject: string;
  received_at: number;
}
