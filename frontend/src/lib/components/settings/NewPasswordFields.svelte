<script lang="ts">
	import FieldBubble from '#lib/components/ui/FieldBubble.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { PASSWORD_MIN } from '#lib/settings/password.js';
	import { shownProblem } from '#lib/validation/check.js';
	import { rules } from '#lib/validation/fields.js';
	import type { FormValidation } from '#lib/validation/form-state.svelte.js';
	import PasswordStrength from './PasswordStrength.svelte';

	// The new password, its strength and the repeat: the same three fields
	// wherever a password is set. The repeat field's id is `{id}-repeat`.
	// The password counts like any limited field; its meter sits right under
	// it. A refused value has no meter: its bubble takes the meter's place.
	let {
		id,
		label = m.settings_password_new(),
		password = $bindable(''),
		repeat = $bindable(''),
		form,
		userInputs,
		required = false,
		floating = false
	}: {
		id: string;
		label?: string;
		password?: string;
		repeat?: string;
		/** The form's validation, holding `newPasswordProblem` as `next` and `repeatProblem` as `repeat`. */
		form: Pick<FormValidation<'next' | 'repeat'>, 'problem' | 'input' | 'blur'>;
		/** Names the strength meter counts against the password. */
		userInputs: string[];
		required?: boolean;
		floating?: boolean;
	} = $props();

	const rule = rules.settings.password;
	const shown = $derived(shownProblem(form.problem('next'), rule, password));
</script>

<div class="space-y-1.5">
	<Input
		{id}
		{label}
		type="password"
		autocomplete="new-password"
		{required}
		{floating}
		bind:value={password}
		oninput={() => (form.input('next'), form.input('repeat'))}
		onblur={() => form.blur('next')}
		problem={form.problem('next')}
		{rule}
		bubble={false}
		hint={m.settings_password_too_short({ min: PASSWORD_MIN })}
	/>
	{#if shown?.severity !== 'error'}
		<!-- Clear of the count that hangs below the field's edge. -->
		<div class="pt-1">
			<PasswordStrength {password} {userInputs} />
		</div>
	{/if}
	{#if shown}
		<div class="pt-2">
			<FieldBubble id="{id}-error" problem={shown} field={label} />
		</div>
	{/if}
</div>
<Input
	id="{id}-repeat"
	label={m.settings_password_repeat()}
	type="password"
	autocomplete="new-password"
	{required}
	{floating}
	bind:value={repeat}
	oninput={() => form.input('repeat')}
	onblur={() => form.blur('repeat')}
	problem={form.problem('repeat')}
/>
