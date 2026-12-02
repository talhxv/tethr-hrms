import {
  IsBoolean,
  IsEmail,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

// What the tethrhq.com server sends. The limits match the website's form.
export class CaptureLeadDto {
  @IsString() @IsNotEmpty() @MaxLength(120)
  name!: string;

  @IsString() @IsNotEmpty() @MaxLength(120)
  title!: string;

  @IsString() @IsNotEmpty() @MaxLength(160)
  company!: string;

  @IsEmail() @MaxLength(254)
  email!: string;

  @IsString() @IsNotEmpty() @MaxLength(160)
  challenge!: string;

  @IsString() @IsNotEmpty() @MaxLength(40)
  headcount!: string;

  @IsString() @IsNotEmpty() @MaxLength(40)
  timeline!: string;

  @IsBoolean()
  verified!: boolean;
}

export class LeadBookingDto {
  @IsISO8601()
  start!: string;

  @IsISO8601()
  end!: string;

  // Shown to staff as a link, so web addresses only.
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  meetLink?: string | null;

  @IsString() @IsNotEmpty() @MaxLength(200)
  eventId!: string;
}
