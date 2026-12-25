'use strict';

// Provider and model metadata is intentionally declarative. Runtime secrets,
// base URLs, and environment overrides remain in server.js.
const MODEL_REGISTRY = Object.freeze({
  openai: {
    id: 'openai',
    display_name: 'OpenAI',
    default_model: 'gpt-5.6-luna',
    transport: {
      adapter: 'openai',
      endpoint: 'responses'
    },
    models: {
      'gpt-6-astra': {
        id: 'gpt-6-astra',
        display_name: 'GPT-6 Astra',
        status: 'active',
        model_type: 'reasoning',
        description: 'Most capable model for complex reasoning, coding, and end-to-end work.',
        context_window: 1050000,
        max_input_tokens: 922000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_endpoints: ['responses', 'chat_completions', 'batch'],
        capabilities: {
          text_input: true,
          image_input: true,
          image_generation: true,
          web_search: true,
          streaming: true,
          conversation_continuation: true
        },
        reasoning: {
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          modes: ['standard', 'pro'],
          summaries: ['auto']
        }
      },
      'gpt-6-luna': {
        id: 'gpt-6-luna',
        display_name: 'GPT-6 Luna',
        status: 'active',
        model_type: 'reasoning',
        description: 'Most efficient model for focused, high-volume tasks.',
        context_window: 1050000,
        max_input_tokens: 922000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_endpoints: ['responses', 'chat_completions', 'batch'],
        capabilities: {
          text_input: true,
          image_input: true,
          image_generation: true,
          web_search: true,
          streaming: true,
          conversation_continuation: true
        },
        reasoning: {
          efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
          summaries: ['auto']
        }
      },
      'gpt-5.6-sol': {
        id: 'gpt-5.6-sol',
        display_name: 'GPT-5.6 Sol',
        status: 'active',
        model_type: 'reasoning',
        description: 'Frontier model for complex professional work.',
        context_window: 1050000,
        max_input_tokens: 922000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_endpoints: ['responses', 'chat_completions', 'batch'],
        capabilities: {
          text_input: true,
          image_input: true,
          image_generation: true,
          web_search: true,
          streaming: true,
          conversation_continuation: true
        },
        reasoning: {
          efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
          modes: ['standard', 'pro'],
          summaries: ['auto']
        }
      },
      'gpt-5.6-terra': {
        id: 'gpt-5.6-terra',
        display_name: 'GPT-5.6 Terra',
        status: 'active',
        model_type: 'reasoning',
        description: 'Balances intelligence and cost.',
        context_window: 1050000,
        max_input_tokens: 922000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_endpoints: ['responses', 'chat_completions', 'batch'],
        capabilities: {
          text_input: true,
          image_input: true,
          image_generation: true,
          web_search: true,
          streaming: true,
          conversation_continuation: true
        },
        reasoning: {
          efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
          modes: ['standard', 'pro'],
          summaries: ['auto']
        }
      },
      'gpt-5.6-luna': {
        id: 'gpt-5.6-luna',
        display_name: 'GPT-5.6 Luna',
        status: 'active',
        model_type: 'reasoning',
        description: 'Optimized for cost-sensitive, high-volume workloads.',
        context_window: 1050000,
        max_input_tokens: 922000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_endpoints: ['responses', 'chat_completions', 'batch'],
        capabilities: {
          text_input: true,
          image_input: true,
          image_generation: true,
          web_search: true,
          streaming: true,
          conversation_continuation: true
        },
        reasoning: {
          efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
          modes: ['standard', 'pro'],
          summaries: ['auto']
        }
      },
      'gpt-5.4-mini': {
        id: 'gpt-5.4-mini',
        display_name: 'GPT-5.4 mini',
        status: 'active',
        model_type: 'reasoning',
        snapshot: 'gpt-5.4-mini-2026-03-17',
        description: 'A fast, efficient model for high-volume workloads.',
        context_window: 400000,
        max_input_tokens: 272000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_endpoints: ['responses', 'chat_completions', 'batch'],
        capabilities: {
          text_input: true,
          image_input: true,
          image_generation: true,
          web_search: true,
          streaming: true,
          conversation_continuation: true
        },
        reasoning: {
          efforts: ['none', 'low', 'medium', 'high', 'xhigh'],
          summaries: ['auto']
        }
      }
    }
  },

  anthropic: {
    id: 'anthropic',
    display_name: 'Anthropic',
    default_model: 'claude-sonnet-5',
    transport: {
      adapter: 'anthropic',
      endpoint: 'messages'
    },
    models: {
      'claude-fable-5': {
        id: 'claude-fable-5',
        display_name: 'Claude Fable 5',
        status: 'active',
        description: 'Next-generation intelligence for long-running agents.',
        context_window: 1000000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        capabilities: {
          text_input: true,
          image_input: false,
          image_generation: false,
          streaming: false,
          conversation_continuation: false
        }
      },
      'claude-opus-5': {
        id: 'claude-opus-5',
        display_name: 'Claude Opus 5',
        status: 'active',
        description: 'For complex agentic coding and enterprise work.',
        context_window: 1000000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        capabilities: {
          text_input: true,
          image_input: false,
          image_generation: false,
          streaming: false,
          conversation_continuation: false
        }
      },
      'claude-sonnet-5': {
        id: 'claude-sonnet-5',
        display_name: 'Claude Sonnet 5',
        status: 'active',
        description: 'The best combination of speed and intelligence.',
        context_window: 1000000,
        max_output_tokens: 128000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        capabilities: {
          text_input: true,
          image_input: false,
          image_generation: false,
          streaming: false,
          conversation_continuation: false
        }
      },
      // Retained because it was the gateway's previous default and remains
      // active, although it is not one of the three newest Claude models.
      'claude-haiku-4-5-20251001': {
        id: 'claude-haiku-4-5-20251001',
        display_name: 'Claude Haiku 4.5',
        status: 'active',
        description: 'Fastest current Claude model for high-volume workloads.',
        context_window: 200000,
        max_output_tokens: 64000,
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        capabilities: {
          text_input: true,
          image_input: false,
          image_generation: false,
          streaming: false,
          conversation_continuation: false
        }
      }
    }
  },

  // Gemini remains in the registry to preserve the existing public contract.
  gemini: {
    id: 'gemini',
    display_name: 'Google Gemini',
    default_model: 'gemini-2.5-flash',
    transport: {
      adapter: 'gemini',
      endpoint: 'generateContent'
    },
    models: {
      'gemini-2.5-flash': {
        id: 'gemini-2.5-flash',
        display_name: 'Gemini 2.5 Flash',
        status: 'active',
        description: 'Existing text-only Gemini integration.',
        input_modalities: ['text'],
        output_modalities: ['text'],
        capabilities: {
          text_input: true,
          image_input: false,
          image_generation: false,
          streaming: false,
          conversation_continuation: false
        }
      }
    }
  }
});

module.exports = { MODEL_REGISTRY };
