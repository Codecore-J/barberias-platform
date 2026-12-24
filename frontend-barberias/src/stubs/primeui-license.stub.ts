export function registerLicense(_license: any): void {}
export function verifyLicense(_product: string, _options?: any): Promise<{ valid: boolean; message?: string }> {
  return Promise.resolve({ valid: true });
}