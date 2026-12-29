export interface ContactChannel {
  readonly id: 'email' | 'instagram' | 'whatsapp' | 'phone';
  readonly heading: string;
  readonly label: string;
  readonly href: string;
  readonly external: boolean;
  readonly ariaLabel: string;
  readonly profileVerified?: boolean;
}

export declare const CONTACT: {
  readonly email: ContactChannel;
  readonly instagram: ContactChannel;
  readonly whatsapp: ContactChannel;
  readonly phone: ContactChannel;
};

export declare const CONTACT_COLUMNS: readonly ContactChannel[];
