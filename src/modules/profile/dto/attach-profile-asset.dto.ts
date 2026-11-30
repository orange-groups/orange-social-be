import { IsUUID, ValidateIf } from 'class-validator';

export class AttachProfileAssetDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID('4')
  assetId?: string;
}
