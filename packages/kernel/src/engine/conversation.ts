/** Only unambiguous social messages take the tool-free path; short task replies stay executable. */
export function isConversationOnly(text: string, hasAttachments = false): boolean {
	if (hasAttachments || text.length > 120) return false;
	const normalized = text.normalize("NFKC").trim().toLowerCase();
	return /^(?:你好(?:啊|呀|哇)?|您好|嗨|哈[喽啰]|早(?:上好)?|中午好|下午好|晚上好|晚安|谢谢(?:你|您)?|多谢|再见|拜拜|hi|hello|hey|good morning|good afternoon|good evening|good night|thanks(?: a lot)?|thank you|bye)[\s!！?？.。~～,，、]*$/u.test(
		normalized,
	);
}
