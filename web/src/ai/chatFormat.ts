/** One turn of the chat format the ready-made model was taught (training/finetune.py). */
export const block = (role: string, text: string): string => `<|im_start|>${role}\n${text}<|im_end|>\n`;
